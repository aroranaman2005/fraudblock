"""
Model Lifecycle & Governance Module
=====================================
Implements Phase 7 of the roadmap:
- Model versioning and auditability
- Prediction logging
- Basic drift detection (PSI / mean shift)
- Model registry with drift alerts
"""

import numpy as np
import pandas as pd
import json
import joblib
import hashlib
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from dataclasses import dataclass, asdict
import threading
from collections import deque
import warnings
warnings.filterwarnings('ignore')

from src.config import (
    MODEL_REGISTRY_PATH, DRIFT_BASELINE_PATH, PREDICTION_LOG_PATH,
    DRIFT_LOG_PATH, PSI_THRESHOLD_WARNING, PSI_THRESHOLD_CRITICAL,
    MEAN_SHIFT_THRESHOLD, PREDICTION_DRIFT_WINDOW, PREDICTION_MEAN_SHIFT,
    MODEL_VERSION, LOGS_DIR
)


@dataclass
class PredictionRecord:
    """Record of a single prediction for logging."""
    prediction_id: str
    timestamp: str
    model_version: str
    fraud_probability: float
    calibrated_probability: float
    risk_level: str
    recommended_action: str
    features: Dict
    latency_ms: float


@dataclass
class DriftAlert:
    """Alert for detected drift."""
    alert_id: str
    timestamp: str
    drift_type: str  # 'feature_drift', 'prediction_drift', 'label_drift'
    severity: str    # 'warning', 'critical'
    feature_name: Optional[str]
    psi_value: Optional[float]
    mean_shift: Optional[float]
    details: str


class PredictionLogger:
    """
    Logs predictions for audit trail and drift monitoring.
    
    Supports:
    - Async logging to avoid latency impact
    - Rolling window for recent predictions
    - Structured JSON logging
    """
    
    def __init__(self, log_path: str = PREDICTION_LOG_PATH, buffer_size: int = 100):
        self.log_path = Path(log_path)
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        
        self.buffer: List[PredictionRecord] = []
        self.buffer_size = buffer_size
        self._lock = threading.Lock()
        
        # Rolling window for drift detection
        self.recent_predictions = deque(maxlen=PREDICTION_DRIFT_WINDOW)
        
    def log_prediction(self, record: PredictionRecord):
        """Log a prediction record."""
        with self._lock:
            self.buffer.append(record)
            self.recent_predictions.append(record.calibrated_probability)
            
            if len(self.buffer) >= self.buffer_size:
                self._flush()
    
    def _flush(self):
        """Flush buffer to disk."""
        if not self.buffer:
            return
        
        with open(self.log_path, 'a') as f:
            for record in self.buffer:
                f.write(json.dumps(asdict(record)) + '\n')
        
        self.buffer = []
    
    def get_recent_prediction_stats(self) -> Dict:
        """Get statistics on recent predictions."""
        if len(self.recent_predictions) == 0:
            return {}
        
        probs = np.array(self.recent_predictions)
        
        return {
            'count': len(probs),
            'mean': float(np.mean(probs)),
            'std': float(np.std(probs)),
            'median': float(np.median(probs)),
            'p95': float(np.percentile(probs, 95)),
            'high_risk_rate': float(np.mean(probs > 0.5))
        }
    
    def close(self):
        """Flush remaining buffer."""
        with self._lock:
            self._flush()


class DriftDetector:
    """
    Detects data and model drift.
    
    Implements:
    - Population Stability Index (PSI) for feature distributions
    - Mean shift detection for numeric features
    - Prediction distribution monitoring
    """
    
    def __init__(self):
        self.baseline_stats: Dict = {}
        self.baseline_histograms: Dict[str, Tuple[np.ndarray, np.ndarray]] = {}
        self.alerts: List[DriftAlert] = []
        self.is_fitted = False
        
    def fit_baseline(self, X: pd.DataFrame):
        """
        Compute baseline statistics from training data.
        
        Args:
            X: Training feature DataFrame
        """
        print("📊 Computing drift detection baseline...")
        
        self.baseline_stats = {}
        self.baseline_histograms = {}
        
        for col in X.columns:
            if X[col].dtype in [np.float64, np.float32, np.int64, np.int32]:
                values = X[col].dropna().values
                
                self.baseline_stats[col] = {
                    'mean': float(np.mean(values)),
                    'std': float(np.std(values)),
                    'min': float(np.min(values)),
                    'max': float(np.max(values)),
                    'median': float(np.median(values)),
                    'p25': float(np.percentile(values, 25)),
                    'p75': float(np.percentile(values, 75))
                }
                
                # Compute histogram for PSI
                hist, bin_edges = np.histogram(values, bins=10, density=True)
                # Avoid zero bins
                hist = np.clip(hist, 1e-6, None)
                self.baseline_histograms[col] = (hist, bin_edges)
        
        self.is_fitted = True
        print(f"✅ Baseline computed for {len(self.baseline_stats)} features")
    
    def detect_drift(
        self,
        X: pd.DataFrame,
        check_features: List[str] = None
    ) -> List[DriftAlert]:
        """
        Check for drift in new data.
        
        Args:
            X: New data to check
            check_features: Specific features to check (None = all)
            
        Returns:
            List of drift alerts
        """
        if not self.is_fitted:
            raise ValueError("Detector not fitted. Call fit_baseline() first.")
        
        alerts = []
        features_to_check = check_features or list(self.baseline_stats.keys())
        
        for col in features_to_check:
            if col not in X.columns:
                continue
            
            if col not in self.baseline_stats:
                continue
            
            values = X[col].dropna().values
            if len(values) == 0:
                continue
            
            # Check PSI
            psi = self._calculate_psi(col, values)
            
            if psi >= PSI_THRESHOLD_CRITICAL:
                alerts.append(DriftAlert(
                    alert_id=self._generate_alert_id(),
                    timestamp=datetime.now().isoformat(),
                    drift_type='feature_drift',
                    severity='critical',
                    feature_name=col,
                    psi_value=psi,
                    mean_shift=None,
                    details=f"Critical PSI drift detected for {col}: {psi:.4f}"
                ))
            elif psi >= PSI_THRESHOLD_WARNING:
                alerts.append(DriftAlert(
                    alert_id=self._generate_alert_id(),
                    timestamp=datetime.now().isoformat(),
                    drift_type='feature_drift',
                    severity='warning',
                    feature_name=col,
                    psi_value=psi,
                    mean_shift=None,
                    details=f"PSI drift warning for {col}: {psi:.4f}"
                ))
            
            # Check mean shift
            baseline_mean = self.baseline_stats[col]['mean']
            baseline_std = self.baseline_stats[col]['std']
            
            if baseline_std > 0:
                current_mean = np.mean(values)
                z_score = abs(current_mean - baseline_mean) / baseline_std
                
                if z_score >= MEAN_SHIFT_THRESHOLD:
                    alerts.append(DriftAlert(
                        alert_id=self._generate_alert_id(),
                        timestamp=datetime.now().isoformat(),
                        drift_type='feature_drift',
                        severity='warning' if z_score < 3 else 'critical',
                        feature_name=col,
                        psi_value=None,
                        mean_shift=z_score,
                        details=f"Mean shift detected for {col}: z={z_score:.2f}"
                    ))
        
        self.alerts.extend(alerts)
        return alerts
    
    def _calculate_psi(self, feature_name: str, current_values: np.ndarray) -> float:
        """
        Calculate Population Stability Index.
        
        PSI = sum((actual% - expected%) * ln(actual% / expected%))
        
        Interpretation:
        - PSI < 0.10: No significant change
        - 0.10 <= PSI < 0.25: Moderate change, investigate
        - PSI >= 0.25: Significant change, action required
        """
        if feature_name not in self.baseline_histograms:
            return 0.0
        
        baseline_hist, bin_edges = self.baseline_histograms[feature_name]
        
        # Compute histogram for current data using same bins
        current_hist, _ = np.histogram(current_values, bins=bin_edges, density=True)
        current_hist = np.clip(current_hist, 1e-6, None)
        
        # Normalize to percentages
        baseline_pct = baseline_hist / baseline_hist.sum()
        current_pct = current_hist / current_hist.sum()
        
        # Calculate PSI
        psi = np.sum((current_pct - baseline_pct) * np.log(current_pct / baseline_pct))
        
        return float(psi)
    
    def check_prediction_drift(
        self,
        recent_probs: List[float],
        baseline_mean: float
    ) -> Optional[DriftAlert]:
        """
        Check if prediction distribution has shifted.
        """
        if len(recent_probs) < 100:
            return None
        
        current_mean = np.mean(recent_probs)
        shift = abs(current_mean - baseline_mean)
        
        if shift >= PREDICTION_MEAN_SHIFT:
            return DriftAlert(
                alert_id=self._generate_alert_id(),
                timestamp=datetime.now().isoformat(),
                drift_type='prediction_drift',
                severity='warning' if shift < 0.1 else 'critical',
                feature_name=None,
                psi_value=None,
                mean_shift=shift,
                details=f"Prediction mean shifted from {baseline_mean:.3f} to {current_mean:.3f}"
            )
        
        return None
    
    def _generate_alert_id(self) -> str:
        """Generate unique alert ID."""
        return hashlib.md5(
            f"{datetime.now().isoformat()}{len(self.alerts)}".encode()
        ).hexdigest()[:12]
    
    def save(self, path: str = DRIFT_BASELINE_PATH):
        """Save baseline to disk."""
        joblib.dump({
            'baseline_stats': self.baseline_stats,
            'baseline_histograms': self.baseline_histograms,
            'is_fitted': self.is_fitted
        }, path)
        print(f"✅ Drift baseline saved to {path}")
    
    @classmethod
    def load(cls, path: str = DRIFT_BASELINE_PATH) -> 'DriftDetector':
        """Load baseline from disk."""
        data = joblib.load(path)
        
        detector = cls()
        detector.baseline_stats = data['baseline_stats']
        detector.baseline_histograms = data['baseline_histograms']
        detector.is_fitted = data['is_fitted']
        
        print(f"✅ Drift baseline loaded from {path}")
        return detector


class ModelRegistry:
    """
    Registry for model versions and metadata.
    
    Tracks:
    - Model versions
    - Training metrics
    - Deployment history
    - Associated artifacts
    """
    
    def __init__(self, registry_path: str = MODEL_REGISTRY_PATH):
        self.registry_path = Path(registry_path)
        self.registry: Dict = self._load_or_create()
    
    def _load_or_create(self) -> Dict:
        """Load existing registry or create new one."""
        if self.registry_path.exists():
            with open(self.registry_path, 'r') as f:
                data = json.load(f)

            # Backward compatibility: older pipelines wrote a flat dict.
            if isinstance(data, dict) and 'models' not in data:
                migrated_entry = {
                    'version': data.get('version', MODEL_VERSION),
                    'registered_at': data.get('trained_at', datetime.now().isoformat()),
                    'metrics': data.get('metrics', {}),
                    'artifact_paths': {},
                    'metadata': {
                        'feature_names': data.get('feature_names', []),
                        'parameters': data.get('parameters', {}),
                        'thresholds': data.get('thresholds', {})
                    },
                    'status': 'registered'
                }
                return {
                    'models': [migrated_entry],
                    'current_version': migrated_entry['version'],
                    'created_at': datetime.now().isoformat(),
                    'migrated_from_legacy': True
                }

            return data
        
        return {
            'models': [],
            'current_version': None,
            'created_at': datetime.now().isoformat()
        }
    
    def register_model(
        self,
        version: str,
        metrics: Dict,
        artifact_paths: Dict,
        metadata: Dict = None
    ):
        """
        Register a new model version.
        
        Args:
            version: Version string (e.g., "1.0.0")
            metrics: Training/validation metrics
            artifact_paths: Paths to model artifacts
            metadata: Additional metadata
        """
        model_entry = {
            'version': version,
            'registered_at': datetime.now().isoformat(),
            'metrics': metrics,
            'artifact_paths': artifact_paths,
            'metadata': metadata or {},
            'status': 'registered'
        }
        
        self.registry['models'].append(model_entry)
        self._save()
        
        print(f"✅ Model version {version} registered")
    
    def promote_to_production(self, version: str):
        """Promote a model version to production."""
        for model in self.registry['models']:
            if model['version'] == version:
                model['status'] = 'production'
                model['promoted_at'] = datetime.now().isoformat()
                self.registry['current_version'] = version
                self._save()
                print(f"✅ Model {version} promoted to production")
                return
        
        raise ValueError(f"Model version {version} not found")
    
    def get_current_version(self) -> Optional[str]:
        """Get current production version."""
        return self.registry.get('current_version')
    
    def get_model_info(self, version: str = None) -> Optional[Dict]:
        """Get info for a specific version or current production."""
        version = version or self.registry.get('current_version')
        
        for model in self.registry['models']:
            if model['version'] == version:
                return model
        
        return None
    
    def list_versions(self) -> List[Dict]:
        """List all registered versions."""
        return self.registry['models']
    
    def _save(self):
        """Save registry to disk."""
        with open(self.registry_path, 'w') as f:
            json.dump(self.registry, f, indent=2, default=str)


class ModelGovernance:
    """
    Comprehensive model governance combining logging, drift detection, and registry.
    """
    
    def __init__(self):
        self.logger = PredictionLogger()
        self.drift_detector = DriftDetector()
        self.registry = ModelRegistry()
        
        self.prediction_count = 0
        self.baseline_prediction_mean: float = 0.5
    
    def initialize_from_training(
        self,
        X_train: pd.DataFrame,
        y_train_prob: np.ndarray,
        model_version: str,
        metrics: Dict,
        artifact_paths: Dict
    ):
        """
        Initialize governance components after training.
        """
        # Set up drift detection baseline
        self.drift_detector.fit_baseline(X_train)
        self.drift_detector.save()
        
        # Store baseline prediction mean
        self.baseline_prediction_mean = float(np.mean(y_train_prob))
        
        # Register model
        self.registry.register_model(
            version=model_version,
            metrics=metrics,
            artifact_paths=artifact_paths,
            metadata={
                'baseline_prediction_mean': self.baseline_prediction_mean,
                'feature_count': len(X_train.columns),
                'training_samples': len(X_train)
            }
        )
    
    def log_and_monitor(
        self,
        prediction_id: str,
        features: Dict,
        fraud_prob: float,
        calibrated_prob: float,
        risk_level: str,
        action: str,
        latency_ms: float
    ) -> List[DriftAlert]:
        """
        Log prediction and check for drift.
        
        Returns any generated alerts.
        """
        # Create prediction record
        record = PredictionRecord(
            prediction_id=prediction_id,
            timestamp=datetime.now().isoformat(),
            model_version=self.registry.get_current_version() or MODEL_VERSION,
            fraud_probability=fraud_prob,
            calibrated_probability=calibrated_prob,
            risk_level=risk_level,
            recommended_action=action,
            features=features,
            latency_ms=latency_ms
        )
        
        # Log prediction
        self.logger.log_prediction(record)
        self.prediction_count += 1
        
        # Periodic drift check
        alerts = []
        if self.prediction_count % 100 == 0:
            # Check prediction drift
            stats = self.logger.get_recent_prediction_stats()
            if stats and 'mean' in stats:
                pred_alert = self.drift_detector.check_prediction_drift(
                    list(self.logger.recent_predictions),
                    self.baseline_prediction_mean
                )
                if pred_alert:
                    alerts.append(pred_alert)
        
        return alerts
    
    def get_health_status(self) -> Dict:
        """Get overall health status of the model deployment."""
        return {
            'model_version': self.registry.get_current_version(),
            'prediction_count': self.prediction_count,
            'recent_prediction_stats': self.logger.get_recent_prediction_stats(),
            'active_alerts': len(self.drift_detector.alerts),
            'status': 'healthy' if len(self.drift_detector.alerts) == 0 else 'degraded'
        }
    
    def shutdown(self):
        """Clean shutdown."""
        self.logger.close()


# Singleton instance for global access
_governance: Optional[ModelGovernance] = None


def get_governance() -> ModelGovernance:
    """Get or create global governance instance."""
    global _governance
    if _governance is None:
        _governance = ModelGovernance()
    return _governance


if __name__ == "__main__":
    print("Testing Model Lifecycle & Governance...")
    
    # Test drift detector
    np.random.seed(42)
    
    # Create baseline data
    baseline_data = pd.DataFrame({
        'amount': np.random.exponential(1000, 1000),
        'balance': np.random.exponential(5000, 1000),
        'velocity': np.random.poisson(5, 1000)
    })
    
    # Create current data with slight drift
    current_data = pd.DataFrame({
        'amount': np.random.exponential(1200, 500),  # Mean shifted
        'balance': np.random.exponential(5000, 500),  # No drift
        'velocity': np.random.poisson(8, 500)  # Slight drift
    })
    
    # Test drift detection
    detector = DriftDetector()
    detector.fit_baseline(baseline_data)
    
    alerts = detector.detect_drift(current_data)
    
    print(f"\nDrift Detection Results:")
    print(f"  Alerts generated: {len(alerts)}")
    for alert in alerts:
        print(f"  - {alert.severity}: {alert.details}")
