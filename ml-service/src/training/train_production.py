"""
Training Pipeline for Fraud Detection

- Precision-Recall vs ROC evaluation
- Class imbalance handling with weights and sampling 
- Stratified and time-based validation with leakage prevention 
- Stateless inference service preparation
- Complete model artifact generation
"""

import pandas as pd
import numpy as np
import joblib
import json
import time
import os
from datetime import datetime
from typing import Dict, Tuple, Optional, List
from sklearn.model_selection import train_test_split, StratifiedKFold, cross_val_score
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.metrics import (
    roc_auc_score, precision_score, recall_score, f1_score,
    average_precision_score, precision_recall_curve, roc_curve,
    classification_report, confusion_matrix, brier_score_loss
)
import lightgbm as lgb
import matplotlib.pyplot as plt
import warnings
warnings.filterwarnings('ignore')

from src.config import (
    TRAIN_PATH, TEST_PATH, MODEL_DIR, ARTIFACTS_DIR,
    LIGHTGBM_MODEL_PATH, SCALER_PATH, ENCODER_PATH,
    CALIBRATOR_PATH, COST_THRESHOLDS_PATH, FEATURE_PIPELINE_PATH, DRIFT_BASELINE_PATH,
    LIGHTGBM_PARAMS, RAW_NUM_COLS, CAT_COLS, LABEL_COL, DROP_COLS,
    TARGET_RECALL, MIN_PRECISION, CV_FOLDS, VALIDATION_RATIO,
    MODEL_REGISTRY_PATH, MODEL_VERSION
)

# Import our custom modules
from src.data_pipeline.feature_engineering import FeatureEngineer, prepare_features_for_training
from src.calibration.probability_calibration import ProbabilityCalibrator, calibrate_with_cv
from src.decision.cost_decision import CostBasedDecisionLayer
from src.governance.model_lifecycle import get_governance


class ProductionTrainingPipeline:
    """    
    This pipeline:
    1. Loads and validates data
    2. Engineers features
    3. Handles class imbalance
    4. Trains model with proper validation
    5. Calibrates probabilities
    6. Optimizes decision thresholds
    7. Generates all artifacts for deployment
    """
    
    def __init__(self, model_version: str = MODEL_VERSION):
        self.model_version = model_version
        self.timestamp = datetime.now().isoformat()
        
        # Pipeline components
        self.feature_engineer: Optional[FeatureEngineer] = None
        self.scaler: Optional[StandardScaler] = None
        self.encoder: Optional[OneHotEncoder] = None
        self.model = None
        self.calibrator: Optional[ProbabilityCalibrator] = None
        self.decision_layer: Optional[CostBasedDecisionLayer] = None
        
        # Training artifacts
        self.feature_names: List[str] = []
        self.training_metrics: Dict = {}
        self.model_info: Dict = {}
        
    def load_data(
        self,
        train_path: str = TRAIN_PATH,
        test_path: str = TEST_PATH
    ) -> Tuple[pd.DataFrame, pd.DataFrame]:
        """Load and validate training/test data."""
        print("\n Loading data...")
        
        train_df = pd.read_csv(train_path)
        test_df = pd.read_csv(test_path)
        
        print(f"   Train shape: {train_df.shape}")
        print(f"   Test shape: {test_df.shape}")
        print(f"   Train fraud rate: {train_df[LABEL_COL].mean():.4f}")  # here it is 0.0006 ie  6 fraud transactions per 10,000
        print(f"   Test fraud rate: {test_df[LABEL_COL].mean():.4f}")    # here it is 0.0032 ie  32 fraud transactions per 10,000
        
        # Validate no data leakage (test should be temporally after train)
        if 'step' in train_df.columns and 'step' in test_df.columns:
            assert train_df['step'].max() <= test_df['step'].min(), \
                "Potential temporal leakage detected!"
        
        return train_df, test_df
    
    def prepare_features(
        self,
        train_df: pd.DataFrame,
        test_df: pd.DataFrame
    ) -> Tuple[pd.DataFrame, pd.DataFrame, pd.Series, pd.Series]:
        """
        Engineer features and prepare for training.
        
        Returns:
            X_train, X_test, y_train, y_test
        """
        print("\n Engineering features...")
        
        # Drop columns that shouldn't be used from training and testing 
        for col in DROP_COLS:
            if col in train_df.columns:
                train_df = train_df.drop(col, axis=1, errors='ignore')
                test_df = test_df.drop(col, axis=1, errors='ignore')
        
        # Extract labels
        y_train = train_df[LABEL_COL].copy()
        y_test = test_df[LABEL_COL].copy()
        
        train_df = train_df.drop(LABEL_COL, axis=1)
        test_df = test_df.drop(LABEL_COL, axis=1)
        
        # Initialize and fit feature engineer
        self.feature_engineer = FeatureEngineer()
        
        # Check if we have user column for user-relative features
        user_col = 'nameOrig' if 'nameOrig' in train_df.columns else None
        
        if user_col:
            X_train = self.feature_engineer.fit_transform(train_df, user_col)
            X_test = self.feature_engineer.transform(test_df, user_col)
        else:
            X_train = self.feature_engineer.fit_transform(train_df)
            X_test = self.feature_engineer.transform(test_df)
        
        # Drop non-numeric and identifier columns
        cols_to_drop = ['nameOrig', 'nameDest'] + [c for c in X_train.columns if 'name' in c.lower()]
        X_train = X_train.drop(columns=[c for c in cols_to_drop if c in X_train.columns], errors='ignore')
        X_test = X_test.drop(columns=[c for c in cols_to_drop if c in X_test.columns], errors='ignore')
        
        # Encode categorical variables
        cat_cols_present = [c for c in CAT_COLS if c in X_train.columns]
        
        if cat_cols_present:
            print(f"   Encoding categorical columns: {cat_cols_present}")
            self.encoder = OneHotEncoder(handle_unknown='ignore', sparse_output=False)
            
            X_train_cat = self.encoder.fit_transform(X_train[cat_cols_present])
            X_test_cat = self.encoder.transform(X_test[cat_cols_present])
            
            cat_feature_names = self.encoder.get_feature_names_out(cat_cols_present).tolist()
            
            # Remove original categorical columns
            X_train = X_train.drop(columns=cat_cols_present)
            X_test = X_test.drop(columns=cat_cols_present)
            
            # Add encoded columns
            X_train = pd.concat([
                X_train.reset_index(drop=True),
                pd.DataFrame(X_train_cat, columns=cat_feature_names)
            ], axis=1)
            
            X_test = pd.concat([
                X_test.reset_index(drop=True),
                pd.DataFrame(X_test_cat, columns=cat_feature_names)
            ], axis=1)
        
        # Ensure consistent columns
        common_cols = list(set(X_train.columns) & set(X_test.columns))
        X_train = X_train[common_cols]
        X_test = X_test[common_cols]
        
        self.feature_names = X_train.columns.tolist()
        
        print(f"   Final feature count: {len(self.feature_names)}")
        print(f"   X_train shape: {X_train.shape}")
        print(f"   X_test shape: {X_test.shape}")
        
        return X_train, X_test, y_train.reset_index(drop=True), y_test.reset_index(drop=True)
    
    def train_model(
        self,
        X_train: pd.DataFrame,
        y_train: pd.Series,
        X_val: Optional[pd.DataFrame] = None,
        y_val: Optional[pd.Series] = None
    ) -> lgb.LGBMClassifier:
        """
        Train LightGBM model with proper handling of class imbalance.
        
        Uses:
        - Class weights for imbalance
        - Early stopping on validation set
        - Stratified cross-validation
        """
        print("\n Training LightGBM model...")
        
        # Calculate class weights
        n_samples = len(y_train)
        n_fraud = y_train.sum()
        n_legit = n_samples - n_fraud
        
        # Scale positive class weight
        scale_pos_weight = n_legit / n_fraud if n_fraud > 0 else 1
        
        print(f"   Samples: {n_samples} (Fraud: {n_fraud}, Legit: {n_legit})")
        print(f"   Scale pos weight: {scale_pos_weight:.2f}")
        
        # Create validation set if not provided
        if X_val is None:
            X_train, X_val, y_train, y_val = train_test_split(
                X_train, y_train,
                test_size=VALIDATION_RATIO,
                stratify=y_train,
                random_state=42
            )
        
        # Update params with computed scale_pos_weight
        params = LIGHTGBM_PARAMS.copy()
        # Remove class_weight if using scale_pos_weight
        if 'class_weight' in params:
            del params['class_weight']
        params['scale_pos_weight'] = scale_pos_weight
        
        # Create and train model
        self.model = lgb.LGBMClassifier(**params)
        
        # Train with early stopping
        self.model.fit(
            X_train, y_train,
            eval_set=[(X_val, y_val)],
            eval_metric='auc',
            callbacks=[
                lgb.early_stopping(stopping_rounds=50, verbose=True),
                lgb.log_evaluation(period=100)
            ]
        )
        
        print(f" Model trained with {self.model.n_estimators_} iterations")
        
        return self.model
    
    def evaluate_model(
        self,
        X_test: pd.DataFrame,
        y_test: pd.Series,
        amounts: Optional[np.ndarray] = None
    ) -> Dict:
        """
        Model evaluation focusing on fraud detection metrics.
        
        Evaluates:
        - Precision-Recall (more important than ROC for imbalanced data)
        - Precision@k for different k values
        - Business metrics (catch rate, false alarm rate)
        """
        print("\n Evaluating model...")
        
        # Get predictions
        y_prob = self.model.predict_proba(X_test)[:, 1]
        y_pred = self.model.predict(X_test)
        
        # Basic metrics
        metrics = {
            'roc_auc': roc_auc_score(y_test, y_prob),
            'avg_precision': average_precision_score(y_test, y_prob),
            'precision': precision_score(y_test, y_pred),
            'recall': recall_score(y_test, y_pred),
            'f1': f1_score(y_test, y_pred)
        }
        
        # Precision@k metrics
        for k in [100, 500, 1000]:
            if k <= len(y_prob):
                top_k_idx = np.argsort(y_prob)[-k:]
                precision_at_k = y_test.iloc[top_k_idx].mean()
                metrics[f'precision@{k}'] = precision_at_k
        
        # Confusion matrix
        cm = confusion_matrix(y_test, y_pred)
        metrics['confusion_matrix'] = cm.tolist()
        
        # Print results
        print("\n" + "="*50)
        print("MODEL EVALUATION RESULTS")
        print("="*50)
        print(f"ROC-AUC Score:      {metrics['roc_auc']:.4f}")
        print(f"Avg Precision (PR): {metrics['avg_precision']:.4f}")
        print(f"Precision:          {metrics['precision']:.4f}")
        print(f"Recall:             {metrics['recall']:.4f}")
        print(f"F1 Score:           {metrics['f1']:.4f}")
        
        if 'precision@100' in metrics:
            print(f"\nPrecision@100:      {metrics['precision@100']:.4f}")
            print(f"Precision@500:      {metrics['precision@500']:.4f}")
            print(f"Precision@1000:     {metrics['precision@1000']:.4f}")
        
        print("\nClassification Report:")
        print(classification_report(y_test, y_pred, target_names=['Legitimate', 'Fraud']))
        
        self.training_metrics = metrics
        return metrics
    
    def calibrate_probabilities(
        self,
        X_val: pd.DataFrame,
        y_val: pd.Series
    ) -> ProbabilityCalibrator:
        """
        Calibrate model probabilities for reliable risk scores.
        """
        print("\n  Calibrating probabilities...")
        
        # Get raw probabilities
        y_prob_raw = self.model.predict_proba(X_val)[:, 1]
        
        # Create and fit calibrator
        self.calibrator = ProbabilityCalibrator(method='isotonic')
        self.calibrator.fit(y_val.values, y_prob_raw)
        
        # Evaluate calibration improvement
        eval_results = self.calibrator.evaluate_calibration(y_val.values, y_prob_raw)
        
        print(f"   Raw Brier Score: {eval_results['raw_brier']:.4f}")
        if 'isotonic_brier' in eval_results:
            print(f"   Calibrated Brier: {eval_results['isotonic_brier']:.4f}")
            print(f"   Improvement: {eval_results['isotonic_improvement']:.1f}%")

        # Persist calibration diagnostics and reliability plot for auditability.
        diagnostics = self.calibrator.calibration_diagnostics(y_val.values, y_prob_raw)
        diagnostics_path = os.path.join(ARTIFACTS_DIR, "calibration_diagnostics.json")
        with open(diagnostics_path, "w") as f:
            json.dump(diagnostics, f, indent=2)
        print(f"   Calibration diagnostics saved to {diagnostics_path}")

        reliability_plot_path = os.path.join(ARTIFACTS_DIR, "reliability_diagram.png")
        self.calibrator.plot_reliability_diagram(
            y_true=y_val.values,
            y_prob_raw=y_prob_raw,
            save_path=reliability_plot_path
        )
        
        return self.calibrator
    
    def optimize_thresholds(
        self,
        X_test: pd.DataFrame,
        y_test: pd.Series,
        amounts: Optional[np.ndarray] = None
    ) -> CostBasedDecisionLayer:
        """
        Find optimal decision thresholds based on cost analysis.
        """
        print("\n💰 Optimizing decision thresholds...")
        
        # Get calibrated probabilities
        y_prob_raw = self.model.predict_proba(X_test)[:, 1]
        
        if self.calibrator is not None:
            y_prob = self.calibrator.calibrate(y_prob_raw)
        else:
            y_prob = y_prob_raw
        
        # Create amount array if not provided
        if amounts is None:
            amounts = np.random.exponential(1000, len(y_test))  # Placeholder
        
        # Create decision layer and optimize
        self.decision_layer = CostBasedDecisionLayer()
        
        # Find cost-optimal threshold
        opt_threshold, _ = self.decision_layer.find_optimal_threshold(
            y_test.values, y_prob, amounts
        )
        
        # Find constrained threshold
        constrained_threshold, _ = self.decision_layer.find_constrained_threshold(
            y_test.values, y_prob,
            min_recall=TARGET_RECALL,
            min_precision=MIN_PRECISION
        )

        precision_threshold, precision_metrics = self.decision_layer.find_precision_optimized_threshold(
            y_test.values,
            y_prob,
            target_recall=TARGET_RECALL,
            min_precision=MIN_PRECISION
        )

        if precision_metrics.get("constraints_met", False):
            print(
                f"   Precision-optimized threshold: {precision_threshold:.3f} | "
                f"Precision={precision_metrics['precision']:.4f}, Recall={precision_metrics['recall']:.4f}"
            )
        else:
            print("   Precision-optimized threshold constraints were not met; using fallback threshold.")
        
        # Setup multi-threshold strategy
        self.decision_layer.setup_multi_threshold_strategy(y_test.values, y_prob)
        
        return self.decision_layer
    
    def cross_validate(
        self,
        X: pd.DataFrame,
        y: pd.Series,
        cv: int = CV_FOLDS
    ) -> Dict:
        """
        Perform stratified cross-validation.
        """
        print(f"\n🔄 Running {cv}-fold stratified cross-validation...")
        
        skf = StratifiedKFold(n_splits=cv, shuffle=True, random_state=42)
        
        scores = {
            'roc_auc': [],
            'avg_precision': [],
            'recall': [],
            'precision': []
        }
        
        for fold, (train_idx, val_idx) in enumerate(skf.split(X, y), 1):
            X_train_fold = X.iloc[train_idx]
            X_val_fold = X.iloc[val_idx]
            y_train_fold = y.iloc[train_idx]
            y_val_fold = y.iloc[val_idx]
            
            # Train fold model
            params = LIGHTGBM_PARAMS.copy()
            params['n_estimators'] = 100  # Faster for CV
            fold_model = lgb.LGBMClassifier(**params)
            fold_model.fit(X_train_fold, y_train_fold)
            
            # Predict
            y_prob = fold_model.predict_proba(X_val_fold)[:, 1]
            y_pred = fold_model.predict(X_val_fold)
            
            # Calculate metrics
            scores['roc_auc'].append(roc_auc_score(y_val_fold, y_prob))
            scores['avg_precision'].append(average_precision_score(y_val_fold, y_prob))
            scores['recall'].append(recall_score(y_val_fold, y_pred))
            scores['precision'].append(precision_score(y_val_fold, y_pred))
            
            print(f"   Fold {fold}: AUC={scores['roc_auc'][-1]:.4f}, "
                  f"AP={scores['avg_precision'][-1]:.4f}")
        
        # Summary
        cv_results = {
            metric: {
                'mean': np.mean(values),
                'std': np.std(values)
            }
            for metric, values in scores.items()
        }
        
        print(f"\n   CV Results:")
        for metric, stats in cv_results.items():
            print(f"   {metric}: {stats['mean']:.4f} (+/- {stats['std']:.4f})")
        
        return cv_results
    
    def save_artifacts(self, output_dir: str = MODEL_DIR):
        """
        Save all training artifacts for deployment.
        """
        print("\n💾 Saving artifacts...")
        
        # Save model
        joblib.dump(self.model, LIGHTGBM_MODEL_PATH)
        print(f"   Model saved to {LIGHTGBM_MODEL_PATH}")
        
        # Save encoder
        if self.encoder is not None:
            joblib.dump(self.encoder, ENCODER_PATH)
            print(f"   Encoder saved to {ENCODER_PATH}")
        
        # Save feature engineer
        if self.feature_engineer is not None:
            self.feature_engineer.save()
        
        # Save calibrator
        if self.calibrator is not None:
            self.calibrator.save()
        
        # Save decision layer
        if self.decision_layer is not None:
            self.decision_layer.save()
        
        # Save model registry info
        model_info = {
            'version': self.model_version,
            'trained_at': self.timestamp,
            'feature_names': self.feature_names,
            'metrics': self.training_metrics,
            'parameters': LIGHTGBM_PARAMS,
            'thresholds': {
                'optimal': self.decision_layer.optimal_threshold if self.decision_layer else None,
                'multi_threshold': self.decision_layer.multi_thresholds if self.decision_layer else None
            }
        }
        
        with open(MODEL_REGISTRY_PATH, 'w') as f:
            json.dump(model_info, f, indent=2, default=str)
        print(f"   Model registry saved to {MODEL_REGISTRY_PATH}")
        
        # Save threshold for backward compatibility
        if self.decision_layer is not None:
            joblib.dump(self.decision_layer.optimal_threshold, 
                       f"{output_dir}/lightgbm_threshold.pkl")
        
        print("\n All artifacts saved successfully!")
        
        return model_info
    




# ---------------------------------------------------------------------------




    # Main pipeline execution
    def run_pipeline(
        self,
        train_path: str = TRAIN_PATH,
        test_path: str = TEST_PATH
    ) -> Dict:
        """
        Run the training pipeline.
        """
        print("="*60)
        print("FRAUD DETECTION MODEL TRAINING")
        print(f"Started: {self.timestamp}")
        print("="*60)
        
        start_time = time.time()
        
        # 1. Load data
        train_df, test_df = self.load_data(train_path, test_path)
        
        # 2. Prepare features
        X_train, X_test, y_train, y_test = self.prepare_features(train_df, test_df)
        
        # 3. Split validation set from training
        X_train_final, X_val, y_train_final, y_val = train_test_split(
            X_train, y_train,
            test_size=VALIDATION_RATIO,
            stratify=y_train,
            random_state=42
        )
        
        # 4. Cross-validation (optional but recommended)
        cv_results = self.cross_validate(X_train, y_train)
        
        # 5. Train final model
        self.train_model(X_train_final, y_train_final, X_val, y_val)
        
        # 6. Evaluate on test set
        metrics = self.evaluate_model(X_test, y_test)
        
        # 7. Calibrate probabilities
        self.calibrate_probabilities(X_val, y_val)
        
        # 8. Optimize thresholds
        self.optimize_thresholds(X_test, y_test)
        
        # 9. Save all artifacts
        model_info = self.save_artifacts()

        # 10. Initialize governance artifacts (drift baseline + registry metadata)
        print("\n Initializing governance artifacts...")
        train_probs = self.model.predict_proba(X_train)[:, 1]
        if self.calibrator is not None:
            train_probs = self.calibrator.calibrate(train_probs)

        governance = get_governance()
        governance.initialize_from_training(
            X_train=X_train,
            y_train_prob=train_probs,
            model_version=self.model_version,
            metrics=self.training_metrics,
            artifact_paths={
                'lightgbm_model': LIGHTGBM_MODEL_PATH,
                'encoder': ENCODER_PATH,
                'scaler': SCALER_PATH,
                'calibrator': CALIBRATOR_PATH,
                'decision_layer': COST_THRESHOLDS_PATH,
                'feature_pipeline': FEATURE_PIPELINE_PATH,
                'drift_baseline': DRIFT_BASELINE_PATH,
            }
        )
        governance.shutdown()
        print(f"   Drift baseline saved to {DRIFT_BASELINE_PATH}")
        
        elapsed_time = time.time() - start_time
        
        print("\n" + "="*60)
        print("TRAINING COMPLETE")
        print(f"Total time: {elapsed_time:.1f} seconds")
        print("="*60)
        
        return {
            'metrics': metrics,
            'cv_results': cv_results,
            'model_info': model_info,
            'elapsed_time': elapsed_time
        }


def train_production_model():
    """Convenience function to train production model."""
    pipeline = ProductionTrainingPipeline()
    return pipeline.run_pipeline()


if __name__ == "__main__":
    train_production_model()