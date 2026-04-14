"""
SHAP-based Explainability Module for Fraud Detection
======================================================
Implements Phase 5 of the roadmap:
- Purpose of explainability in risk systems
- Local vs global explanations
- SHAP-based feature contribution analysis
- Stored explanation JSON per transaction
"""

import numpy as np
import pandas as pd
import joblib
import json
from typing import Dict, List, Optional, Tuple, Union
from dataclasses import dataclass, asdict
import warnings
warnings.filterwarnings('ignore')

try:
    import shap
    SHAP_AVAILABLE = True
except ImportError:
    SHAP_AVAILABLE = False
    print("⚠️  SHAP not installed. Install with: pip install shap")

from src.config import (
    SHAP_EXPLAINER_PATH, SHAP_BACKGROUND_PATH,
    SHAP_MAX_SAMPLES, TOP_K_FEATURES, ARTIFACTS_DIR
)


@dataclass
class FeatureContribution:
    """Individual feature's contribution to prediction."""
    feature_name: str
    feature_value: float
    shap_value: float
    contribution_direction: str  # 'increases_risk' or 'decreases_risk'
    importance_rank: int


@dataclass
class TransactionExplanation:
    """Complete explanation for a single transaction."""
    transaction_id: str
    fraud_probability: float
    base_value: float  # Expected value (average model output)
    top_risk_factors: List[FeatureContribution]
    top_protective_factors: List[FeatureContribution]
    explanation_text: str
    raw_shap_values: Dict[str, float]


class FraudExplainer:
    """
    SHAP-based explainability for fraud detection models.
    
    Provides both local (per-transaction) and global (model-wide) explanations.
    
    Key concepts:
    - SHAP values: How much each feature contributes to pushing the prediction
      away from the base value (average prediction)
    - Positive SHAP = increases fraud probability
    - Negative SHAP = decreases fraud probability
    """
    
    def __init__(self, model=None, feature_names: List[str] = None):
        """
        Initialize explainer.
        
        Args:
            model: Trained model (LightGBM, XGBoost, etc.)
            feature_names: List of feature names
        """
        if not SHAP_AVAILABLE:
            raise ImportError("SHAP library not available. Install with: pip install shap")
        
        self.model = model
        self.feature_names = feature_names
        self.explainer: Optional[shap.Explainer] = None
        self.background_data: Optional[np.ndarray] = None
        self.base_value: float = 0.5
        self.is_fitted = False
        
        # Global importance cache
        self._global_importance: Optional[Dict] = None
    
    def fit(
        self,
        X_background: Union[np.ndarray, pd.DataFrame],
        max_samples: int = SHAP_MAX_SAMPLES
    ) -> 'FraudExplainer':
        """
        Fit the SHAP explainer on background data.
        
        Args:
            X_background: Background dataset for SHAP (typically training data)
            max_samples: Maximum samples to use for background
            
        Returns:
            self for method chaining
        """
        if self.model is None:
            raise ValueError("Model not set. Initialize with model or call set_model()")
        
        print("📊 Fitting SHAP explainer...")
        
        # Subsample if necessary
        if len(X_background) > max_samples:
            indices = np.random.choice(len(X_background), max_samples, replace=False)
            X_background = X_background.iloc[indices] if isinstance(X_background, pd.DataFrame) \
                          else X_background[indices]
        
        self.background_data = X_background
        
        # Set feature names
        if isinstance(X_background, pd.DataFrame):
            self.feature_names = X_background.columns.tolist()
        
        # Create appropriate explainer based on model type
        model_type = type(self.model).__name__
        
        if 'LGBM' in model_type or 'LightGBM' in model_type:
            self.explainer = shap.TreeExplainer(
                self.model,
                X_background,
                feature_perturbation='interventional'
            )
        elif 'XGB' in model_type:
            self.explainer = shap.TreeExplainer(self.model)
        else:
            # Fallback to model-agnostic KernelExplainer
            print("   Using KernelExplainer (slower but model-agnostic)")
            self.explainer = shap.KernelExplainer(
                self.model.predict_proba,
                shap.sample(X_background, min(100, len(X_background)))
            )
        
        # Get base value
        self.base_value = self.explainer.expected_value
        if isinstance(self.base_value, np.ndarray):
            self.base_value = self.base_value[1]  # Use probability of fraud class
        
        self.is_fitted = True
        print(f"✅ SHAP explainer fitted. Base value: {self.base_value:.4f}")
        
        return self
    
    def explain_transaction(
        self,
        transaction: Union[np.ndarray, pd.DataFrame, Dict],
        transaction_id: str = "unknown",
        fraud_probability: float = None,
        top_k: int = TOP_K_FEATURES
    ) -> TransactionExplanation:
        """
        Generate explanation for a single transaction.
        
        Args:
            transaction: Single transaction features
            transaction_id: Identifier for the transaction
            fraud_probability: Pre-computed fraud probability
            top_k: Number of top features to include
            
        Returns:
            TransactionExplanation with detailed breakdown
        """
        if not self.is_fitted:
            raise ValueError("Explainer not fitted. Call fit() first.")
        
        # Convert to DataFrame if needed
        if isinstance(transaction, dict):
            transaction = pd.DataFrame([transaction])
        elif isinstance(transaction, np.ndarray):
            if transaction.ndim == 1:
                transaction = transaction.reshape(1, -1)
            transaction = pd.DataFrame(transaction, columns=self.feature_names)
        
        # Compute SHAP values
        shap_values = self.explainer.shap_values(transaction)
        
        # Handle different SHAP output formats
        if isinstance(shap_values, list):
            shap_values = shap_values[1]  # Use fraud class
        if shap_values.ndim > 1:
            shap_values = shap_values[0]  # First (only) sample
        
        # Get feature values
        feature_values = transaction.values.flatten()
        
        # Create contributions list
        contributions = []
        for i, (name, value, shap_val) in enumerate(
            zip(self.feature_names, feature_values, shap_values)
        ):
            contributions.append(FeatureContribution(
                feature_name=name,
                feature_value=float(value),
                shap_value=float(shap_val),
                contribution_direction='increases_risk' if shap_val > 0 else 'decreases_risk',
                importance_rank=0  # Will be set after sorting
            ))
        
        # Sort by absolute SHAP value
        contributions.sort(key=lambda x: abs(x.shap_value), reverse=True)
        for i, c in enumerate(contributions):
            c.importance_rank = i + 1
        
        # Split into risk and protective factors
        risk_factors = [c for c in contributions if c.shap_value > 0][:top_k]
        protective_factors = [c for c in contributions if c.shap_value < 0][:top_k]
        
        # Generate explanation text
        explanation_text = self._generate_explanation_text(
            risk_factors, protective_factors, fraud_probability
        )
        
        # Raw SHAP values as dict
        raw_shap = {name: float(val) for name, val in zip(self.feature_names, shap_values)}
        
        return TransactionExplanation(
            transaction_id=transaction_id,
            fraud_probability=fraud_probability or 0.0,
            base_value=float(self.base_value),
            top_risk_factors=risk_factors,
            top_protective_factors=protective_factors,
            explanation_text=explanation_text,
            raw_shap_values=raw_shap
        )
    
    def explain_batch(
        self,
        X: Union[np.ndarray, pd.DataFrame],
        transaction_ids: List[str] = None,
        probabilities: np.ndarray = None
    ) -> List[TransactionExplanation]:
        """
        Generate explanations for multiple transactions.
        
        Args:
            X: Feature matrix
            transaction_ids: List of transaction IDs
            probabilities: Pre-computed probabilities
            
        Returns:
            List of TransactionExplanation objects
        """
        if transaction_ids is None:
            transaction_ids = [f"txn_{i}" for i in range(len(X))]
        if probabilities is None:
            probabilities = [None] * len(X)
        
        explanations = []
        for i in range(len(X)):
            if isinstance(X, pd.DataFrame):
                txn = X.iloc[[i]]
            else:
                txn = X[i:i+1]
            
            exp = self.explain_transaction(
                txn,
                transaction_id=transaction_ids[i],
                fraud_probability=probabilities[i] if probabilities[i] is not None else None
            )
            explanations.append(exp)
        
        return explanations
    
    def get_global_importance(
        self,
        X: Union[np.ndarray, pd.DataFrame],
        max_samples: int = 1000
    ) -> Dict[str, float]:
        """
        Compute global feature importance using mean absolute SHAP values.
        
        Args:
            X: Dataset to compute importance on
            max_samples: Maximum samples to use
            
        Returns:
            Dictionary of feature name -> importance score
        """
        if not self.is_fitted:
            raise ValueError("Explainer not fitted. Call fit() first.")
        
        print("📊 Computing global feature importance...")
        
        # Subsample if needed
        if len(X) > max_samples:
            indices = np.random.choice(len(X), max_samples, replace=False)
            X = X.iloc[indices] if isinstance(X, pd.DataFrame) else X[indices]
        
        # Compute SHAP values
        shap_values = self.explainer.shap_values(X)
        
        if isinstance(shap_values, list):
            shap_values = shap_values[1]
        
        # Mean absolute SHAP value per feature
        importance = np.abs(shap_values).mean(axis=0)
        
        self._global_importance = {
            name: float(imp) for name, imp in 
            sorted(zip(self.feature_names, importance), key=lambda x: -x[1])
        }
        
        print("✅ Global importance computed")
        return self._global_importance
    
    def _generate_explanation_text(
        self,
        risk_factors: List[FeatureContribution],
        protective_factors: List[FeatureContribution],
        probability: float = None
    ) -> str:
        """Generate human-readable explanation text."""
        
        lines = []
        
        if probability is not None:
            risk_level = "HIGH" if probability > 0.7 else "MEDIUM" if probability > 0.3 else "LOW"
            lines.append(f"Risk Assessment: {risk_level} ({probability*100:.1f}% fraud probability)")
            lines.append("")
        
        if risk_factors:
            lines.append("Key Risk Factors:")
            for i, factor in enumerate(risk_factors[:3], 1):
                lines.append(f"  {i}. {self._format_factor(factor)}")
        
        if protective_factors:
            lines.append("")
            lines.append("Protective Factors:")
            for i, factor in enumerate(protective_factors[:3], 1):
                lines.append(f"  {i}. {self._format_factor(factor)}")
        
        return "\n".join(lines)
    
    def _format_factor(self, factor: FeatureContribution) -> str:
        """Format a single factor for display."""
        direction = "↑" if factor.shap_value > 0 else "↓"
        impact = abs(factor.shap_value)
        
        # Feature-specific formatting
        name = factor.feature_name.replace("_", " ").title()
        value = factor.feature_value
        
        if 'amount' in factor.feature_name.lower():
            value_str = f"${value:,.2f}"
        elif 'ratio' in factor.feature_name.lower() or 'percentile' in factor.feature_name.lower():
            value_str = f"{value:.2%}"
        elif factor.feature_value == int(factor.feature_value):
            value_str = f"{int(value)}"
        else:
            value_str = f"{value:.4f}"
        
        return f"{name}: {value_str} {direction} (impact: {impact:.4f})"
    
    def to_json(self, explanation: TransactionExplanation) -> str:
        """Convert explanation to JSON string."""
        return json.dumps(self._explanation_to_dict(explanation), indent=2)
    
    def _explanation_to_dict(self, exp: TransactionExplanation) -> Dict:
        """Convert explanation to dictionary."""
        return {
            'transaction_id': exp.transaction_id,
            'fraud_probability': exp.fraud_probability,
            'base_value': exp.base_value,
            'top_risk_factors': [
                {
                    'feature': f.feature_name,
                    'value': f.feature_value,
                    'shap_value': f.shap_value,
                    'rank': f.importance_rank
                }
                for f in exp.top_risk_factors
            ],
            'top_protective_factors': [
                {
                    'feature': f.feature_name,
                    'value': f.feature_value,
                    'shap_value': f.shap_value,
                    'rank': f.importance_rank
                }
                for f in exp.top_protective_factors
            ],
            'explanation_text': exp.explanation_text,
            'raw_shap_values': exp.raw_shap_values
        }
    
    def save(self, path: str = SHAP_EXPLAINER_PATH):
        """Save explainer to disk."""
        if not self.is_fitted:
            raise ValueError("Cannot save unfitted explainer")
        
        # SHAP explainers can be tricky to serialize
        # Save components separately
        joblib.dump({
            'feature_names': self.feature_names,
            'base_value': self.base_value,
            'background_data': self.background_data,
            'global_importance': self._global_importance
        }, path)
        
        print(f"✅ Explainer metadata saved to {path}")
        print("   Note: Full explainer must be recreated with model")
    
    @classmethod
    def load(cls, path: str, model) -> 'FraudExplainer':
        """Load explainer from disk."""
        data = joblib.load(path)
        
        explainer = cls(model=model, feature_names=data['feature_names'])
        explainer.background_data = data['background_data']
        explainer._global_importance = data['global_importance']
        explainer.base_value = data['base_value']
        
        # Refit the SHAP explainer with loaded background
        if explainer.background_data is not None:
            background_df = pd.DataFrame(
                explainer.background_data, 
                columns=explainer.feature_names
            )
            explainer.fit(background_df)
        
        print(f"✅ Explainer loaded from {path}")
        return explainer
    
    def set_model(self, model):
        """Set or update the model."""
        self.model = model
        self.is_fitted = False


def create_explanation_for_api(
    explainer: FraudExplainer,
    transaction_features: Dict,
    transaction_id: str,
    fraud_probability: float
) -> Dict:
    """
    Create explanation suitable for API response.
    
    Args:
        explainer: Fitted FraudExplainer
        transaction_features: Transaction as dictionary
        transaction_id: Transaction identifier
        fraud_probability: Model's fraud probability
        
    Returns:
        Dictionary ready for JSON serialization
    """
    explanation = explainer.explain_transaction(
        transaction_features,
        transaction_id=transaction_id,
        fraud_probability=fraud_probability
    )
    
    return explainer._explanation_to_dict(explanation)


class SimpleExplainer:
    """
    Fallback explainer when SHAP is not available.
    
    Uses simple feature importance from the model.
    """
    
    def __init__(self, model, feature_names: List[str]):
        self.model = model
        self.feature_names = feature_names
        
    def explain_transaction(
        self,
        transaction: Dict,
        fraud_probability: float
    ) -> Dict:
        """Generate simple explanation based on feature values and known patterns."""
        
        explanation = {
            'fraud_probability': fraud_probability,
            'risk_factors': [],
            'explanation_text': ''
        }
        
        # Simple rule-based explanations
        amount = transaction.get('amount', 0)
        old_balance = transaction.get('oldbalanceOrg', 0)
        
        if amount > 0 and old_balance > 0:
            if amount / old_balance > 0.9:
                explanation['risk_factors'].append({
                    'feature': 'amount_to_balance_ratio',
                    'reason': 'Transaction amount nearly equals entire balance'
                })
        
        if transaction.get('type') in ['TRANSFER', 'CASH_OUT']:
            explanation['risk_factors'].append({
                'feature': 'transaction_type',
                'reason': f"Transaction type '{transaction.get('type')}' is higher risk"
            })
        
        if old_balance == 0 and amount > 0:
            explanation['risk_factors'].append({
                'feature': 'zero_balance',
                'reason': 'Transaction from zero balance account'
            })
        
        return explanation


if __name__ == "__main__":
    print("Testing SHAP Explainability Module...")
    
    if SHAP_AVAILABLE:
        # Create dummy model and data for testing
        from sklearn.ensemble import RandomForestClassifier
        
        np.random.seed(42)
        X = np.random.randn(1000, 5)
        y = (X[:, 0] + X[:, 1] > 0).astype(int)
        
        feature_names = ['feature_a', 'feature_b', 'feature_c', 'feature_d', 'feature_e']
        X_df = pd.DataFrame(X, columns=feature_names)
        
        # Train simple model
        model = RandomForestClassifier(n_estimators=10, random_state=42)
        model.fit(X, y)
        
        # Create explainer
        explainer = FraudExplainer(model=model, feature_names=feature_names)
        explainer.fit(X_df)
        
        # Explain single transaction
        test_txn = X_df.iloc[[0]]
        prob = model.predict_proba(test_txn)[0][1]
        
        explanation = explainer.explain_transaction(
            test_txn,
            transaction_id="test_001",
            fraud_probability=prob
        )
        
        print("\nSample Explanation:")
        print(explanation.explanation_text)
        print("\nTop Risk Factors:")
        for f in explanation.top_risk_factors[:3]:
            print(f"  {f.feature_name}: SHAP={f.shap_value:.4f}")
    else:
        print("SHAP not available. Using SimpleExplainer instead.")