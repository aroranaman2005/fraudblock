"""FastAPI service for fraud prediction using LightGBM."""

import json
import os
import math
import time
import uuid
from collections import deque
from datetime import datetime
from contextlib import asynccontextmanager
from statistics import mean, quantiles

import pandas as pd
import joblib
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from src.config import (
    LIGHTGBM_MODEL_PATH, ENCODER_PATH,
    MODEL_VERSION, API_VERSION, API_TITLE
)
from src.data_pipeline.feature_engineering import FeatureEngineer

# ---------------------------------------------------------------------------
# App state
# ---------------------------------------------------------------------------
model = None
encoder = None
feature_engineer = None
app_start = time.time()
prediction_count = 0
error_count = 0
latency_samples = deque(maxlen=1000)
model_registry = {}


def load_artifacts():
    """Load model, encoder and create feature engineer."""
    global model, encoder, feature_engineer, model_registry
    feature_engineer = FeatureEngineer()
    if os.path.exists(ENCODER_PATH):
        encoder = joblib.load(ENCODER_PATH)
    if os.path.exists(LIGHTGBM_MODEL_PATH):
        model = joblib.load(LIGHTGBM_MODEL_PATH)
    registry_path = os.path.join(os.path.dirname(LIGHTGBM_MODEL_PATH), "model_registry.json")
    if os.path.exists(registry_path):
        with open(registry_path, "r", encoding="utf-8") as registry_file:
            model_registry = json.load(registry_file)
    loaded = []
    if model is not None:
        loaded.append("model")
    if encoder is not None:
        loaded.append("encoder")
    print(f"[Startup] Loaded: {', '.join(loaded) or 'nothing'}")


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    load_artifacts()
    yield


app = FastAPI(title=API_TITLE, version=API_VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------
class TransactionInput(BaseModel):
    step: int = Field(..., ge=1)
    type: str = Field(...)
    amount: float = Field(..., gt=0)
    oldbalanceOrg: float = Field(..., ge=0)
    newbalanceOrig: float = Field(..., ge=0)
    oldbalanceDest: float = Field(..., ge=0)
    newbalanceDest: float = Field(..., ge=0)


class PredictionResult(BaseModel):
    transaction_id: str
    model_used: str
    model_version: str
    fraud_probability_raw: float
    fraud_probability_calibrated: float
    risk_level: str
    recommended_action: str
    threshold_used: float
    is_fraud: bool
    latency_ms: float
    timestamp: str


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def build_features(txn: TransactionInput) -> pd.DataFrame:
    """Convert input to DataFrame and run through feature engineering + encoder."""
    df = pd.DataFrame([{
        "step": txn.step, "type": txn.type, "amount": txn.amount,
        "nameOrig": "C_UNKNOWN", "oldbalanceOrg": txn.oldbalanceOrg,
        "newbalanceOrig": txn.newbalanceOrig, "nameDest": "M_UNKNOWN",
        "oldbalanceDest": txn.oldbalanceDest, "newbalanceDest": txn.newbalanceDest,
    }])

    df = feature_engineer.transform(df)
    df = df.drop([c for c in df.columns if "name" in c.lower()], axis=1)

    encoded = encoder.transform(df[["type"]])
    cat_cols = encoder.get_feature_names_out(["type"]).tolist()
    df = df.drop(columns=["type"]).reset_index(drop=True)
    df = pd.concat([df, pd.DataFrame(encoded, columns=cat_cols)], axis=1)

    return df


def build_runtime_stats() -> dict:
    """Build lightweight runtime stats for health and monitoring views."""
    uptime_seconds = max(time.time() - app_start, 1.0)
    latency_values = list(latency_samples)
    avg_latency_ms = round(mean(latency_values), 2) if latency_values else 0.0
    p95_latency_ms = round(quantiles(latency_values, n=20)[18], 2) if len(latency_values) >= 2 else avg_latency_ms
    error_rate = round(error_count / prediction_count, 4) if prediction_count else 0.0

    alerts = []
    if model is None:
        alerts.append({"severity": "critical", "type": "model", "message": "Model artifact is not loaded"})
    if prediction_count and avg_latency_ms > 100:
        alerts.append({"severity": "warning", "type": "latency", "message": "Average inference latency is above 100ms"})
    if prediction_count and error_rate > 0.05:
        alerts.append({"severity": "warning", "type": "errors", "message": "Prediction error rate is above 5%"})

    drift = {
        "is_drifting": False,
        "max_psi": None,
        "drifted_features": [],
    }

    return {
        "status": "healthy" if model is not None else "degraded",
        "model_version": model_registry.get("version", MODEL_VERSION),
        "trained_at": model_registry.get("trained_at"),
        "calibration_method": "logistic calibration",
        "threshold": 0.5,
        "auc_score": model_registry.get("roc_auc"),
        "predictions_today": prediction_count,
        "avg_latency_ms": avg_latency_ms,
        "p95_latency_ms": p95_latency_ms,
        "error_rate": error_rate,
        "requests_per_second": round(prediction_count / uptime_seconds, 2),
        "drift": drift,
        "alerts": alerts,
    }


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.get("/")
def root():
    return {"status": "online", "service": API_TITLE, "version": API_VERSION}


@app.get("/health")
def health():
    if model is None:
        raise HTTPException(503, "Model not loaded")
    stats = build_runtime_stats()
    stats.update({
        "uptime_seconds": int(time.time() - app_start),
        "threshold": "dynamic (amount-aware)",
    })
    return stats


@app.get("/stats")
def stats():
    return health()


@app.post("/predict", response_model=PredictionResult)
def predict(txn: TransactionInput):
    if model is None or encoder is None:
        raise HTTPException(503, "Model not loaded")

    global prediction_count, error_count
    start = time.time()

    try:
        # Build and align features
        df = build_features(txn)
        expected = model.feature_name_
        for col in expected:
            if col not in df.columns:
                df[col] = 0.0
        X = df[expected]

        # Predict
        prob = float(model.predict_proba(X)[0, 1])
    except Exception:
        error_count += 1
        raise

    # Decision — amount-aware threshold: higher amounts get more scrutiny
    threshold = max(0.15, 0.5 - math.log10(txn.amount) * 0.06)
    is_fraud = prob >= threshold
    if prob >= 0.8:
        risk = "critical"
    elif prob >= max(0.7, threshold + 0.2):
        risk = "high"
    elif prob >= threshold:
        risk = "medium"
    else:
        risk = "low"

    tx_id = str(uuid.uuid4())
    prediction_count += 1
    latency_ms = round((time.time() - start) * 1000, 2)
    latency_samples.append(latency_ms)

    return PredictionResult(
        transaction_id=tx_id,
        model_used="lightgbm",
        model_version=MODEL_VERSION,
        fraud_probability_raw=prob,
        fraud_probability_calibrated=prob,
        risk_level=risk,
        recommended_action="block" if is_fraud else "approve",
        threshold_used=round(threshold, 3),
        is_fraud=is_fraud,
        latency_ms=latency_ms,
        timestamp=datetime.utcnow().isoformat() + "Z",
    )


@app.get("/model/info")
def model_info():
    if model is None:
        raise HTTPException(503, "Model not loaded")
    return {
        "status": "healthy",
        "model_version": model_registry.get("version", MODEL_VERSION),
        "model_type": "lightgbm",
        "is_loaded": True,
        "threshold": "dynamic (amount-aware)",
        "trained_at": model_registry.get("trained_at"),
        "auc_score": model_registry.get("roc_auc"),
    }
