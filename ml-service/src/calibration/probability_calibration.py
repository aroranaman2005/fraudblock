"""
Probability Calibration Module for Fraud Detection
==================================================
Implements Phase 3 of the roadmap:
- Platt Scaling (sigmoid calibration)
- Isotonic Regression calibration
- Reliability curve analysis
- Calibrated model artifact generation
"""

import numpy as np
import pandas as pd
import joblib
import matplotlib.pyplot as plt
import os
from datetime import datetime
from typing import Tuple, Dict, Optional, Union
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_predict
import warnings
warnings.filterwarnings('ignore')

from src.config import (
    CALIBRATOR_PATH, ISOTONIC_CALIBRATOR_PATH, PLATT_CALIBRATOR_PATH,
    CALIBRATION_METHOD, CALIBRATION_CV_FOLDS, RELIABILITY_BINS,
    ARTIFACTS_DIR
)


class ProbabilityCalibrator:
    """
    Calibrates model probabilities to produce well-calibrated risk scores.
    
    This class implements two calibration methods:
    
    1. Platt Scaling: Fits a sigmoid function to map raw probabilities
       - Best for: Models with systematic over/under-confidence
       - Assumes: Sigmoid-shaped calibration curve
       
    2. Isotonic Regression: Non-parametric monotonic calibration
       - Best for: Complex miscalibration patterns
       - More flexible but requires more data
    """
    
    ARTIFACT_VERSION = "2.0"

    def __init__(self, method: str = CALIBRATION_METHOD):
        """
        Initialize calibrator.
        
        Args:
            method: 'platt', 'isotonic', or 'both'
        """
        self.method = method
        self.platt_calibrator: Optional[LogisticRegression] = None
        self.isotonic_calibrator: Optional[IsotonicRegression] = None
        self.is_fitted = False
        
        # Calibration metrics
        self.calibration_metrics: Dict = {}

    @staticmethod
    def _to_1d_prob_array(y_prob: np.ndarray) -> np.ndarray:
        """Normalize probability-like input to contiguous 1D float array."""
        arr = np.asarray(y_prob, dtype=float)
        if arr.ndim == 2 and arr.shape[1] == 1:
            arr = arr[:, 0]
        elif arr.ndim > 1:
            arr = arr.reshape(-1)
        return np.clip(arr, 0.0, 1.0)
    
    def fit(self, y_true: np.ndarray, y_prob: np.ndarray) -> 'ProbabilityCalibrator':
        """
        Fit calibration models on validation data.
        
        IMPORTANT: Use a held-out validation set, not training data!
        
        Args:
            y_true: True binary labels
            y_prob: Raw predicted probabilities from the model
            
        Returns:
            self for method chaining
        """
        y_true = np.asarray(y_true).reshape(-1)
        y_prob = self._to_1d_prob_array(y_prob)
        y_prob_2d = y_prob.reshape(-1, 1)
        
        if self.method in ['platt', 'both']:
            print("Fitting Platt Scaling calibrator...")
            self.platt_calibrator = LogisticRegression(
                solver='lbfgs',
                max_iter=1000
            )
            self.platt_calibrator.fit(y_prob_2d, y_true)
            
        if self.method in ['isotonic', 'both']:
            print("Fitting Isotonic Regression calibrator...")
            self.isotonic_calibrator = IsotonicRegression(
                y_min=0, 
                y_max=1, 
                out_of_bounds='clip'
            )
            self.isotonic_calibrator.fit(y_prob, y_true)
        
        # Compute calibration metrics
        self._compute_calibration_metrics(y_true, y_prob)
        
        self.is_fitted = True
        print("✅ Calibration fitting complete")
        
        return self
    
    def calibrate(self, y_prob: np.ndarray, method: Optional[str] = None) -> np.ndarray:
        """
        Calibrate raw probabilities.
        
        Args:
            y_prob: Raw predicted probabilities
            method: Override default method ('platt' or 'isotonic')
            
        Returns:
            Calibrated probabilities
        """
        if not self.is_fitted:
            raise ValueError("Calibrator not fitted. Call fit() first.")
        
        method = method or self.method
        y_prob = self._to_1d_prob_array(y_prob)
        
        if method == 'platt' and self.platt_calibrator is not None:
            return self.platt_calibrator.predict_proba(
                y_prob.reshape(-1, 1)
            )[:, 1]
            
        elif method == 'isotonic' and self.isotonic_calibrator is not None:
            return np.clip(self.isotonic_calibrator.predict(y_prob), 0.0, 1.0)
            
        elif method == 'both':
            # Average of both methods
            platt_prob = self.platt_calibrator.predict_proba(
                y_prob.reshape(-1, 1)
            )[:, 1]
            isotonic_prob = np.clip(self.isotonic_calibrator.predict(y_prob), 0.0, 1.0)
            return np.clip((platt_prob + isotonic_prob) / 2, 0.0, 1.0)
        
        else:
            raise ValueError(f"Unknown calibration method: {method}")
    
    def _compute_calibration_metrics(self, y_true: np.ndarray, y_prob: np.ndarray):
        """Compute metrics to evaluate calibration quality."""
        
        # Expected Calibration Error (ECE)
        fraction_of_positives, mean_predicted_value = calibration_curve(
            y_true, y_prob, n_bins=RELIABILITY_BINS, strategy='uniform'
        )
        
        # ECE: Average absolute difference between predicted and actual
        ece = np.mean(np.abs(fraction_of_positives - mean_predicted_value))
        
        # Maximum Calibration Error (MCE)
        mce = np.max(np.abs(fraction_of_positives - mean_predicted_value))
        
        # Brier Score (mean squared error of probability predictions)
        brier_score = np.mean((y_prob - y_true) ** 2)
        
        self.calibration_metrics = {
            'ece': float(ece),
            'mce': float(mce),
            'brier_score': float(brier_score),
            'n_samples': len(y_true),
            'positive_rate': float(y_true.mean()),
            'mean_predicted': float(y_prob.mean())
        }
        
        print(f"\n📈 Pre-Calibration Metrics:")
        print(f"   ECE (Expected Calibration Error): {ece:.4f}")
        print(f"   MCE (Max Calibration Error): {mce:.4f}")
        print(f"   Brier Score: {brier_score:.4f}")
    
    def evaluate_calibration(self, y_true: np.ndarray, y_prob_raw: np.ndarray) -> Dict:
        """
        Evaluate calibration improvement.
        
        Args:
            y_true: True labels
            y_prob_raw: Raw (uncalibrated) probabilities
            
        Returns:
            Dictionary with before/after calibration metrics
        """
        y_true = np.asarray(y_true).reshape(-1)
        y_prob_raw = self._to_1d_prob_array(y_prob_raw)

        # Raw metrics
        raw_brier = np.mean((y_prob_raw - y_true) ** 2)
        
        results = {'raw_brier': float(raw_brier)}
        
        if self.method in ['platt', 'both'] and self.platt_calibrator is not None:
            y_prob_platt = self.calibrate(y_prob_raw, method='platt')
            platt_brier = np.mean((y_prob_platt - y_true) ** 2)
            results['platt_brier'] = float(platt_brier)
            results['platt_improvement'] = float((raw_brier - platt_brier) / raw_brier * 100)
            
        if self.method in ['isotonic', 'both'] and self.isotonic_calibrator is not None:
            y_prob_isotonic = self.calibrate(y_prob_raw, method='isotonic')
            isotonic_brier = np.mean((y_prob_isotonic - y_true) ** 2)
            results['isotonic_brier'] = float(isotonic_brier)
            results['isotonic_improvement'] = float((raw_brier - isotonic_brier) / raw_brier * 100)
        
        return results

    def calibration_diagnostics(self, y_true: np.ndarray, y_prob_raw: np.ndarray) -> Dict:
        """Return pre/post calibration diagnostics including ECE and Brier."""
        y_true = np.asarray(y_true).reshape(-1)
        y_prob_raw = self._to_1d_prob_array(y_prob_raw)
        y_prob_cal = self.calibrate(y_prob_raw)

        pre = analyze_calibration(y_true, y_prob_raw)
        post = analyze_calibration(y_true, y_prob_cal)

        return {
            "raw": pre["summary"],
            "calibrated": post["summary"],
            "improvement": {
                "ece_reduction": float(pre["summary"]["expected_calibration_error"] - post["summary"]["expected_calibration_error"]),
                "brier_reduction": float(pre["summary"]["brier_score"] - post["summary"]["brier_score"])
            },
            "bin_analysis_raw": pre["bins"],
            "bin_analysis_calibrated": post["bins"]
        }
    
    def plot_reliability_diagram(
        self, 
        y_true: np.ndarray, 
        y_prob_raw: np.ndarray,
        save_path: Optional[str] = None
    ) -> plt.Figure:
        """
        Generate reliability diagram showing calibration curves.
        
        A well-calibrated model should have predictions along the diagonal.
        
        Args:
            y_true: True labels
            y_prob_raw: Raw predicted probabilities
            save_path: Path to save figure
            
        Returns:
            Matplotlib figure
        """
        fig, axes = plt.subplots(1, 2, figsize=(14, 5))
        
        # Plot 1: Calibration curves comparison
        ax1 = axes[0]
        
        # Perfect calibration line
        ax1.plot([0, 1], [0, 1], 'k--', label='Perfect calibration')
        
        # Raw probabilities
        fraction_raw, mean_raw = calibration_curve(
            y_true, y_prob_raw, n_bins=RELIABILITY_BINS
        )
        ax1.plot(mean_raw, fraction_raw, 'b-o', label='Raw model')
        
        # Platt calibrated
        if self.platt_calibrator is not None:
            y_prob_platt = self.calibrate(y_prob_raw, method='platt')
            fraction_platt, mean_platt = calibration_curve(
                y_true, y_prob_platt, n_bins=RELIABILITY_BINS
            )
            ax1.plot(mean_platt, fraction_platt, 'g-s', label='Platt scaling')
        
        # Isotonic calibrated
        if self.isotonic_calibrator is not None:
            y_prob_isotonic = self.calibrate(y_prob_raw, method='isotonic')
            fraction_iso, mean_iso = calibration_curve(
                y_true, y_prob_isotonic, n_bins=RELIABILITY_BINS
            )
            ax1.plot(mean_iso, fraction_iso, 'r-^', label='Isotonic')
        
        ax1.set_xlabel('Mean Predicted Probability')
        ax1.set_ylabel('Fraction of Positives')
        ax1.set_title('Reliability Diagram (Calibration Curve)')
        ax1.legend(loc='lower right')
        ax1.grid(True, alpha=0.3)
        
        # Plot 2: Histogram of predictions
        ax2 = axes[1]
        ax2.hist(y_prob_raw, bins=50, alpha=0.5, label='Raw', density=True)
        
        if self.isotonic_calibrator is not None:
            y_prob_calibrated = self.calibrate(y_prob_raw)
            ax2.hist(y_prob_calibrated, bins=50, alpha=0.5, 
                    label='Calibrated', density=True)
        
        ax2.set_xlabel('Predicted Probability')
        ax2.set_ylabel('Density')
        ax2.set_title('Distribution of Predictions')
        ax2.legend()
        ax2.grid(True, alpha=0.3)
        
        plt.tight_layout()
        
        if save_path:
            plt.savefig(save_path, dpi=150, bbox_inches='tight')
            print(f"✅ Reliability diagram saved to {save_path}")
        
        return fig
    
    def save(self, path: str = CALIBRATOR_PATH):
        """Save calibrator to disk."""
        if not self.is_fitted:
            raise ValueError("Cannot save unfitted calibrator")
        
        payload = {
            'artifact_version': self.ARTIFACT_VERSION,
            'created_at': datetime.utcnow().isoformat() + "Z",
            'method': self.method,
            'platt_calibrator': self.platt_calibrator,
            'isotonic_calibrator': self.isotonic_calibrator,
            'calibration_metrics': self.calibration_metrics,
            'is_fitted': self.is_fitted
        }
        joblib.dump(payload, path)
        print(f"✅ Calibrator saved to {path}")
    
    @classmethod
    def load(cls, path: str = CALIBRATOR_PATH) -> 'ProbabilityCalibrator':
        """Load calibrator from disk."""
        data = joblib.load(path)

        required_keys = {
            'method', 'platt_calibrator', 'isotonic_calibrator',
            'calibration_metrics', 'is_fitted'
        }
        missing = required_keys - set(data.keys())
        if missing:
            raise ValueError(
                f"Calibrator artifact is missing required keys: {sorted(missing)}"
            )
        
        calibrator = cls(method=data['method'])
        calibrator.platt_calibrator = data['platt_calibrator']
        calibrator.isotonic_calibrator = data['isotonic_calibrator']
        calibrator.calibration_metrics = data['calibration_metrics']
        calibrator.is_fitted = data['is_fitted']
        
        if not calibrator.is_fitted:
            raise ValueError("Loaded calibrator artifact is not fitted")

        if calibrator.method in ['platt', 'both'] and calibrator.platt_calibrator is None:
            raise ValueError("Calibrator artifact invalid: platt calibrator missing")
        if calibrator.method in ['isotonic', 'both'] and calibrator.isotonic_calibrator is None:
            raise ValueError("Calibrator artifact invalid: isotonic calibrator missing")

        artifact_version = data.get("artifact_version", "legacy")
        print(f"✅ Calibrator loaded from {path} (artifact_version={artifact_version})")
        return calibrator


def calibrate_with_cv(
    model,
    X: np.ndarray,
    y: np.ndarray,
    method: str = 'isotonic',
    cv: int = CALIBRATION_CV_FOLDS
) -> CalibratedClassifierCV:
    """
    Create a calibrated classifier using cross-validation.
    
    This wraps the model to produce calibrated probabilities.
    Useful when you want to calibrate and predict in one step.
    
    Args:
        model: Trained classifier with predict_proba method
        X: Feature matrix
        y: Labels
        method: 'sigmoid' (Platt) or 'isotonic'
        cv: Number of CV folds
        
    Returns:
        Calibrated classifier
    """
    print(f"📊 Calibrating model with {cv}-fold CV using {method} method...")
    
    calibrated_model = CalibratedClassifierCV(
        model, 
        method=method, 
        cv=cv
    )
    calibrated_model.fit(X, y)
    
    print("✅ Model calibration complete")
    return calibrated_model


def analyze_calibration(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    n_bins: int = RELIABILITY_BINS
) -> Dict:
    """
    Comprehensive calibration analysis.
    
    Args:
        y_true: True labels
        y_prob: Predicted probabilities
        n_bins: Number of bins for analysis
        
    Returns:
        Dictionary with calibration statistics per bin
    """
    # Create bins
    bin_edges = np.linspace(0, 1, n_bins + 1)
    bin_indices = np.digitize(y_prob, bin_edges[1:-1])
    
    analysis = {
        'bins': [],
        'summary': {}
    }
    
    total_ece = 0
    total_samples = len(y_true)
    
    for i in range(n_bins):
        mask = bin_indices == i
        bin_count = mask.sum()
        
        if bin_count > 0:
            bin_true_rate = y_true[mask].mean()
            bin_pred_mean = y_prob[mask].mean()
            bin_error = abs(bin_true_rate - bin_pred_mean)
            
            analysis['bins'].append({
                'bin': i,
                'range': f"{bin_edges[i]:.2f}-{bin_edges[i+1]:.2f}",
                'count': int(bin_count),
                'true_positive_rate': float(bin_true_rate),
                'mean_predicted_prob': float(bin_pred_mean),
                'calibration_error': float(bin_error)
            })
            
            total_ece += bin_error * (bin_count / total_samples)
    
    analysis['summary'] = {
        'expected_calibration_error': float(total_ece),
        'brier_score': float(np.mean((y_prob - y_true) ** 2)),
        'log_loss': float(-np.mean(
            y_true * np.log(np.clip(y_prob, 1e-15, 1)) + 
            (1 - y_true) * np.log(np.clip(1 - y_prob, 1e-15, 1))
        ))
    }
    
    return analysis


if __name__ == "__main__":
    # Test calibration module
    print("Testing Probability Calibration Module...")
    
    # Create synthetic data
    np.random.seed(42)
    n_samples = 1000
    
    # Simulate miscalibrated predictions (overconfident)
    y_true = np.random.binomial(1, 0.1, n_samples)
    y_prob_raw = np.clip(
        np.where(y_true == 1, 
                 np.random.beta(5, 2, n_samples),  # Fraud
                 np.random.beta(2, 5, n_samples)), # Non-fraud
        0.001, 0.999
    )
    
    # Fit calibrator
    calibrator = ProbabilityCalibrator(method='both')
    calibrator.fit(y_true, y_prob_raw)
    
    # Evaluate
    results = calibrator.evaluate_calibration(y_true, y_prob_raw)
    print(f"\nCalibration Results:")
    for key, value in results.items():
        print(f"  {key}: {value:.4f}")
    
    # Analysis
    analysis = analyze_calibration(y_true, y_prob_raw)
    print(f"\nPre-calibration ECE: {analysis['summary']['expected_calibration_error']:.4f}")