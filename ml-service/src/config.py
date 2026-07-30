"""
Configuration Settings for FraudBlock (Simplified)
===================================================
Centralized configuration including paths and model parameters.
"""

import os

# =============================================================================
# PROJECT PATHS
# =============================================================================

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DATA_DIR = os.path.join(BASE_DIR, "data")
MODEL_DIR = os.path.join(BASE_DIR, "model")
LOGS_DIR = os.path.join(BASE_DIR, "logs")

# Ensure directories exist
for dir_path in [MODEL_DIR, LOGS_DIR]:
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
LIGHTGBM_MODEL_PATH = os.path.join(MODEL_DIR, "lightgbm.pkl")
LOGISTIC_MODEL_PATH = os.path.join(MODEL_DIR, "logistic.pkl")

MODEL_VERSION = "1.0.0"

# =============================================================================
# FEATURE CONFIGURATION
# =============================================================================

RAW_NUM_COLS = [
    "step", "amount",
    "oldbalanceOrg", "newbalanceOrig",
    "oldbalanceDest", "newbalanceDest"
]

CAT_COLS = ["type"]
VALID_TRANSACTION_TYPES = ["CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER"]
DROP_COLS = ["nameOrig", "nameDest", "isFlaggedFraud"]
LABEL_COL = "isFraud"

# =============================================================================
# SERVICE CONFIGURATION
# =============================================================================

API_HOST = "0.0.0.0"
API_PORT = 8000
API_VERSION = "v1"
API_TITLE = "Transaction Fraud Detection Service"

MAX_INFERENCE_LATENCY_MS = 100
LOG_LEVEL = "INFO"
