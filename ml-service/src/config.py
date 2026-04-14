"""
Configuration Settings for FraudBlock
===================================================================
This module centralizes all configuration settings including paths, model parameters, cost matrices, drift detection thresholds, and business rules.
"""

import os
from datetime import datetime

# =============================================================================
# PROJECT PATHS
# =============================================================================

# Project root directory
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Common folders
DATA_DIR = os.path.join(BASE_DIR, "data")
MODEL_DIR = os.path.join(BASE_DIR, "model")
LOGS_DIR = os.path.join(BASE_DIR, "logs")
ARTIFACTS_DIR = os.path.join(BASE_DIR, "artifacts")

# Ensure directories exist
for dir_path in [MODEL_DIR, LOGS_DIR, ARTIFACTS_DIR]:
    os.makedirs(dir_path, exist_ok=True)

# Data paths
RAW_PATH = os.path.join(DATA_DIR, "raw.csv")
TRAIN_PATH = os.path.join(DATA_DIR, "train.csv")
TEST_PATH = os.path.join(DATA_DIR, "test.csv")

# =============================================================================
# MODEL ARTIFACTS PATHS
# =============================================================================

SCALER_PATH = os.path.join(MODEL_DIR, "scaler.pkl")
ENCODER_PATH = os.path.join(MODEL_DIR, "encoder.pkl")

# Model paths
LOGISTIC_MODEL_PATH = os.path.join(MODEL_DIR, "logistic.pkl")
LIGHTGBM_MODEL_PATH = os.path.join(MODEL_DIR, "lightgbm.pkl")  # Back to production model - more reliable

# Calibration models 
CALIBRATOR_PATH = os.path.join(MODEL_DIR, "calibrator.pkl")
ISOTONIC_CALIBRATOR_PATH = os.path.join(MODEL_DIR, "isotonic_calibrator.pkl")
PLATT_CALIBRATOR_PATH = os.path.join(MODEL_DIR, "platt_calibrator.pkl")

# Threshold files
LOGISTIC_THRESHOLD_PATH = os.path.join(MODEL_DIR, "logistic_threshold.pkl")
LIGHTGBM_THRESHOLD_PATH = os.path.join(MODEL_DIR, "lightgbm_threshold.pkl")
COST_THRESHOLDS_PATH = os.path.join(MODEL_DIR, "cost_thresholds.pkl")

# SHAP explainer
SHAP_EXPLAINER_PATH = os.path.join(MODEL_DIR, "shap_explainer.pkl")
SHAP_BACKGROUND_PATH = os.path.join(MODEL_DIR, "shap_background.pkl")

# Feature pipeline artifacts
FEATURE_PIPELINE_PATH = os.path.join(MODEL_DIR, "feature_pipeline.pkl")
FEATURE_STATS_PATH = os.path.join(MODEL_DIR, "feature_stats.pkl")
USER_PROFILES_PATH = os.path.join(MODEL_DIR, "user_profiles.pkl")

# Model registry and versioning
MODEL_REGISTRY_PATH = os.path.join(MODEL_DIR, "model_registry.json")
MODEL_VERSION = "1.0.0"

# Drift detection baselines
DRIFT_BASELINE_PATH = os.path.join(MODEL_DIR, "drift_baseline.pkl")

# Logs
PREDICTION_LOG_PATH = os.path.join(LOGS_DIR, "predictions.jsonl")
FEEDBACK_LOG_PATH = os.path.join(LOGS_DIR, "feedback.jsonl")
DRIFT_LOG_PATH = os.path.join(LOGS_DIR, "drift_alerts.jsonl")

# =============================================================================
# FEATURE CONFIGURATION
# =============================================================================

# Original numeric columns from raw data
RAW_NUM_COLS = [
    "step",
    "amount",
    "oldbalanceOrg",
    "newbalanceOrig",
    "oldbalanceDest",
    "newbalanceDest"
]

# Categorical columns
CAT_COLS = ["type"]

# Transaction types
VALID_TRANSACTION_TYPES = ["CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER"]

# Engineered feature columns (generated during feature engineering)
ENGINEERED_FEATURES = [
    # Balance-related features
    "balance_diff_orig",
    "balance_diff_dest",
    "balance_ratio_orig",
    "balance_ratio_dest",
    "amount_to_old_balance_ratio",
    
    # Velocity features (rolling windows)
    "txn_count_last_1h",
    "txn_count_last_24h",
    "txn_amount_sum_1h",
    "txn_amount_sum_24h",
    "txn_amount_avg_1h",
    "txn_amount_avg_24h",
    
    # User-relative normalization features
    "amount_zscore_user",
    "amount_percentile_user",
    "deviation_from_user_mean",
    
    # Anomaly indicators
    "is_round_amount",
    "is_high_amount",
    "is_zero_balance_orig",
    "is_zero_balance_dest",
    "amount_matches_balance",
    
    # Time-based features
    "hour_of_day",
    "day_of_week",
    "is_weekend",
    "is_night_transaction",
]

# All feature columns (after engineering)
ALL_FEATURE_COLS = RAW_NUM_COLS + ENGINEERED_FEATURES

# Columns to drop from raw data
DROP_COLS = ["nameOrig", "nameDest", "isFlaggedFraud"]

# Label column
LABEL_COL = "isFraud"

# =============================================================================
# MODEL HYPERPARAMETERS
# =============================================================================

# LightGBM parameters (optimized for fraud detection)
LIGHTGBM_PARAMS = {
    "n_estimators": 500,
    "learning_rate": 0.03,
    "num_leaves": 63,
    "max_depth": 8,
    "min_child_samples": 100,
    "subsample": 0.8,
    "subsample_freq": 1,
    "colsample_bytree": 0.8,
    "reg_alpha": 0.1,
    "reg_lambda": 0.1,
    "class_weight": "balanced",
    "random_state": 42,
    "n_jobs": -1,
    "verbose": -1,
    "importance_type": "gain"
}

# Logistic Regression parameters
LOGISTIC_PARAMS = {
    "C": 0.1,
    "penalty": "l2",
    "solver": "lbfgs",
    "max_iter": 1000,
    "class_weight": "balanced",
    "random_state": 42,
    "n_jobs": -1
}

# =============================================================================
# COST-BASED DECISION CONFIGURATION
# =============================================================================

# Cost matrix for fraud detection
# These should be calibrated based on actual business costs
# IMPROVED FOR PRECISION: Increased false_positive cost to 50 to reduce customer friction
COST_MATRIX = {
    "false_positive": 50.0,      # Cost of flagging legitimate transaction (customer friction) - INCREASED
    "false_negative": 500.0,     # Cost of missing fraud (actual fraud loss + reputation)
    "true_positive": -100.0,     # Benefit of catching fraud (negative = benefit)
    "true_negative": 0.0         # No cost for correct legitimate classification
}

# Alternative: Amount-based cost calculation
# IMPROVED FOR PRECISION: Increased FP_RATE to 0.05 to penalize false blocks more
COST_FP_RATE = 0.05      # 5% of transaction amount as FP cost (friction cost) - INCREASED
COST_FN_RATE = 1.0       # 100% of transaction amount as FN cost (full loss)
INVESTIGATION_COST = 10.0  # Fixed cost per investigation - INCREASED

# Multi-threshold strategy (base configuration)
# IMPROVED FOR PRECISION: Raised thresholds to be more conservative with auto-decisions
THRESHOLD_CONFIG = {
    "auto_approve": 0.05,      # Below this: auto-approve (LOWERED for safety)
    "low_risk_review": 0.20,   # 0.05-0.20: low risk review (LOWERED)
    "medium_risk_review": 0.50, # 0.20-0.50: medium risk review (LOWERED)
    "high_risk_review": 0.80,  # 0.50-0.80: high risk review (RAISED)
    "auto_decline": 0.90       # Above this: auto-decline (RAISED from 0.85)
}

# =============================================================================
# AMOUNT-BASED FRAUD DETECTION CONFIGURATION
# =============================================================================

# Amount-based thresholds for improved precision
# Higher amounts require stricter fraud probability thresholds
# IMPROVED FOR PRECISION: Increased thresholds to reduce false positives
AMOUNT_BASED_THRESHOLDS = {
    "micro": {
        "max_amount": 100,
        "threshold": 0.15,
        "review_type": "auto_approve",
        "description": "Micro transactions - quick approve path"
    },
    "small": {
        "max_amount": 1000,
        "threshold": 0.35,
        "review_type": "quick_review",
        "description": "Small transactions - quick verification"
    },
    "medium": {
        "max_amount": 10000,
        "threshold": 0.60,
        "review_type": "standard_review",
        "description": "Medium-value - standard analyst review"
    },
    "large": {
        "max_amount": float('inf'),
        "threshold": 0.85,
        "review_type": "enhanced_review",
        "description": "High-value - enhanced scrutiny"
    }
}

# =============================================================================
# TIERED REVIEW SYSTEM CONFIGURATION
# =============================================================================

# Tiered decision system for balancing fraud detection with operational efficiency
# IMPROVED FOR PRECISION: Raised thresholds to reduce auto-blocks, rely more on analyst review
TIERED_REVIEW_CONFIG = {
    "tier_1_auto_approve": {
        "threshold_max": 0.10,
        "action": "auto_approve",
        "review_time_minutes": 0,
        "description": "No review needed - instant approval (HIGH CONFIDENCE LEGIT)"
    },
    "tier_2_quick_check": {
        "threshold_min": 0.10,
        "threshold_max": 0.25,
        "action": "quick_review",
        "review_type": "sms_or_email_verification",
        "review_time_minutes": 3,
        "description": "Optional SMS/email verification"
    },
    "tier_3_standard_review": {
        "threshold_min": 0.25,
        "threshold_max": 0.70,
        "action": "standard_review",
        "review_type": "analyst_review",
        "review_time_minutes": 15,
        "description": "Human analyst checks transaction details (MAIN TIER FOR BORDERLINE)"
    },
    "tier_4_enhanced_review": {
        "threshold_min": 0.70,
        "threshold_max": 0.95,
        "action": "enhanced_review",
        "review_type": "senior_analyst_deep_check",
        "review_time_minutes": 30,
        "description": "Senior analyst + additional background checks"
    },
    "tier_5_auto_block": {
        "threshold_min": 0.95,
        "action": "auto_block",
        "review_type": "manual_appeal_only",
        "review_time_minutes": 0,
        "description": "Automatic decline - manual appeal process (ONLY FOR EXTREME FRAUD CONFIDENCE)"
    }
}

# Target metrics for threshold tuning
# IMPROVED FOR PRECISION: Lowered min precision since tiered approach handles borderline cases
TARGET_RECALL = 0.95           # Catch 95% of frauds (still maintained via analyst review)
MIN_PRECISION = 0.60           # Target 60%+ precision for auto-decisions (INCREASED from 0.50)
MAX_FPR = 0.005                # Max 0.5% false positive rate for auto-block tier (HALVED)

# =============================================================================
# CALIBRATION CONFIGURATION
# =============================================================================

CALIBRATION_METHOD = "isotonic"  # Options: "platt", "isotonic", "both"
CALIBRATION_CV_FOLDS = 5

# Reliability diagram bins
RELIABILITY_BINS = 10

# =============================================================================
# EXPLAINABILITY CONFIGURATION
# =============================================================================

# SHAP configuration
SHAP_MAX_SAMPLES = 1000        # Max samples for background dataset
SHAP_NUM_EXPLANATIONS = 100    # Number of samples for force plot

# Top features to show in explanations
TOP_K_FEATURES = 10

# =============================================================================
# DRIFT DETECTION CONFIGURATION
# =============================================================================

# Population Stability Index (PSI) thresholds
PSI_THRESHOLD_WARNING = 0.10   # Moderate distribution shift
PSI_THRESHOLD_CRITICAL = 0.25  # Significant distribution shift requiring retraining

# Mean shift detection (z-score based)
MEAN_SHIFT_THRESHOLD = 2.0     # Standard deviations from training mean

# Prediction drift monitoring
PREDICTION_DRIFT_WINDOW = 1000  # Number of predictions to check
PREDICTION_MEAN_SHIFT = 0.05    # Alert if mean prediction shifts by more than 5%

# Feature drift monitoring
FEATURE_DRIFT_CHECK_INTERVAL = 3600  # Check every hour (seconds)

# =============================================================================
# HUMAN-IN-THE-LOOP CONFIGURATION
# =============================================================================

# Feedback collection
FEEDBACK_BATCH_SIZE = 100      # Min feedback samples before retraining evaluation
MIN_FEEDBACK_FOR_RETRAIN = 500 # Min total feedback samples for retraining

# Retraining triggers
RETRAIN_IF_PRECISION_DROP = 0.10  # Retrain if precision drops by 10%
RETRAIN_IF_RECALL_DROP = 0.10     # Retrain if recall drops by 10%
RETRAIN_INTERVAL_DAYS = 30        # Regular retraining interval

# Label noise handling
LABEL_CONFIDENCE_THRESHOLD = 0.90  # Confidence threshold for label acceptance

# =============================================================================
# SERVICE CONFIGURATION
# =============================================================================

# API settings
API_HOST = "0.0.0.0"
API_PORT = 8000
API_VERSION = "v1"
API_TITLE = "Transaction Fraud Detection Service"

# Latency constraints
MAX_INFERENCE_LATENCY_MS = 100  # Maximum allowed inference latency
LATENCY_PERCENTILE_TARGET = 0.95  # 95th percentile target

# Rate limiting
RATE_LIMIT_REQUESTS = 1000     # Max requests per minute
RATE_LIMIT_BURST = 100         # Burst allowance

# Health check
HEALTH_CHECK_INTERVAL = 60     # Seconds between health checks

# =============================================================================
# VALIDATION CONFIGURATION
# =============================================================================

# Train/test split
TRAIN_RATIO = 0.8
VALIDATION_RATIO = 0.1  # From training set for calibration

# Stratified split configuration
STRATIFIED_SPLIT = True
TIME_BASED_SPLIT = True  # Use temporal ordering for split

# Cross-validation
CV_FOLDS = 5
CV_STRATIFIED = True

# =============================================================================
# LOGGING CONFIGURATION
# =============================================================================

LOG_LEVEL = "INFO"
LOG_FORMAT = "%(asctime)s | %(levelname)s | %(name)s | %(message)s"

# Prediction logging
LOG_ALL_PREDICTIONS = True
LOG_HIGH_RISK_ONLY = False
HIGH_RISK_THRESHOLD = 0.5

# =============================================================================
# BUSINESS RULES
# =============================================================================

# Amount thresholds for different treatment
HIGH_VALUE_THRESHOLD = 10000   # Transactions above this get extra scrutiny
MICRO_TRANSACTION = 10         # Transactions below this might be auto-approved

# Velocity limits
MAX_TRANSACTIONS_PER_HOUR = 10
MAX_AMOUNT_PER_HOUR = 50000

# High risk locations (placeholder)
HIGH_RISK_LOCATIONS = []

# =============================================================================
# RUNTIME CONFIGURATION
# =============================================================================

# Current model version info (updated during deployment)
CURRENT_MODEL_INFO = {
    "version": MODEL_VERSION,
    "trained_date": datetime.now().isoformat(),
    "model_type": "lightgbm",
    "calibration_method": CALIBRATION_METHOD,
    "threshold_strategy": "cost_optimized"
}

# Legacy compatibility
LOGISTIC_THRESHOLD = 0.96
LIGHTGBM_THRESHOLD = 0.8