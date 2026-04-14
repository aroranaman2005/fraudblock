from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional, Dict, List, Any
import pandas as pd
import numpy as np
import joblib
import json
import time
import uuid
import os
from datetime import datetime
from contextlib import asynccontextmanager

from src.config import (
    LOGISTIC_MODEL_PATH, LIGHTGBM_MODEL_PATH, SCALER_PATH, ENCODER_PATH,
    CALIBRATOR_PATH, COST_THRESHOLDS_PATH, FEATURE_PIPELINE_PATH,
    SHAP_EXPLAINER_PATH, MODEL_REGISTRY_PATH, DRIFT_BASELINE_PATH,
    RAW_NUM_COLS, CAT_COLS, MODEL_VERSION, API_VERSION, API_TITLE, ARTIFACTS_DIR,
    MAX_INFERENCE_LATENCY_MS, THRESHOLD_CONFIG
)

from src.data_pipeline.feature_engineering import FeatureEngineer
from src.calibration.probability_calibration import ProbabilityCalibrator
from src.decision.cost_decision import CostBasedDecisionLayer
from src.governance.model_lifecycle import (
    ModelGovernance, PredictionLogger, DriftDetector, get_governance
)
from src.feedback.human_feedback import get_feedback_system


# =============================================================================
# FEATURE ENGINEERING HELPER
# =============================================================================

def add_fraud_features(df):
    print("Adding fraud features...")
    """Add engineered features that capture fraud patterns"""
    df = df.copy()  # used so that the original dataFrame is not modified
    
    # Balance error detection (anomaly in transfers)
    df['balance_error_orig'] = df['newbalanceOrig'] - (df['oldbalanceOrg'] - df['amount'])
    df['balance_error_dest'] = df['newbalanceDest'] - (df['oldbalanceDest'] + df['amount'])
    
    # Balance ratios
    df['balance_ratio_orig'] = df['amount'] / (df['oldbalanceOrg'] + 1)
    df['balance_ratio_dest'] = df['amount'] / (df['oldbalanceDest'] + 1)
    
    # Account drain indicators
    df['is_account_drained'] = (df['newbalanceOrig'] == 0).astype(int)
    df['drain_percentage'] = df['amount'] / (df['oldbalanceOrg'] + 1)
    
    # Amount-based features
    df['amount_log'] = np.log1p(df['amount'])
    df['is_round_amount'] = (df['amount'] % 1000 == 0).astype(int)
    df['is_large_amount'] = (df['amount'] > 200000).astype(int)
    
    # Zero balance patterns (highly suspicious)
    df['orig_zero_balance'] = (df['oldbalanceOrg'] == 0).astype(int)
    df['dest_zero_balance'] = (df['oldbalanceDest'] == 0).astype(int)
    df['both_zero_balance'] = ((df['oldbalanceOrg'] == 0) & (df['oldbalanceDest'] == 0)).astype(int)
    
    # Transfer patterns
    df['full_transfer'] = (df['amount'] == df['oldbalanceOrg']).astype(int)
    df['amount_equals_dest_new'] = (df['amount'] == df['newbalanceDest']).astype(int)
    
    # Suspicious combinations
    df['suspicious_zero_dest'] = ((df['newbalanceDest'] == 0) & (df['amount'] > 0)).astype(int)
    df['merchant_indicator'] = ((df['oldbalanceDest'] == 0) & (df['newbalanceDest'] == 0)).astype(int)
    
    # Time features
    df['hour_of_day'] = df['step'] % 24
    df['day_of_week'] = (df['step'] // 24) % 7
    df['is_night'] = ((df['hour_of_day'] >= 22) | (df['hour_of_day'] <= 6)).astype(int)
    df['is_weekend'] = (df['day_of_week'] >= 5).astype(int)
    
    return df


"""To build a single-row transaction DataFrame with only model input fields."""
def _transaction_df(payload: Dict[str, Any]) -> pd.DataFrame:
    fields = [
        "step", "type", "amount", "oldbalanceOrg", "newbalanceOrig","oldbalanceDest", "newbalanceDest"
    ]
    return pd.DataFrame([{k: payload[k] for k in fields}])


"""Prepare LightGBM features from either persisted pipeline or legacy helper."""
def _prepare_lightgbm_features(df_txn: pd.DataFrame) -> pd.DataFrame:
    df = df_txn.copy()

    # Preferred path: persisted feature pipeline from training.
    if model_state.feature_engineer is not None and model_state.feature_engineer.is_fitted:
        df = model_state.feature_engineer.transform(df)
        cat_cols_present = [c for c in CAT_COLS if c in df.columns]

        X_num = df.drop(columns=cat_cols_present, errors='ignore')

        if cat_cols_present:
            X_cat = model_state.encoder.transform(df[cat_cols_present])
            X_cat_df = pd.DataFrame(
                X_cat,
                columns=model_state.encoder.get_feature_names_out(cat_cols_present)
            )
            X_final = pd.concat([X_num.reset_index(drop=True), X_cat_df], axis=1)
        else:
            X_final = X_num.reset_index(drop=True)

        # Align to exact training schema when available.
        expected = getattr(model_state.lightgbm_model, "feature_name_", None)
        if expected:
            for col in expected:
                if col not in X_final.columns:
                    X_final[col] = 0.0
            X_final = X_final[list(expected)]

        return X_final

    df = add_fraud_features(df)
    feature_cols = RAW_NUM_COLS + [
        'balance_error_orig', 'balance_error_dest', 'balance_ratio_orig', 'balance_ratio_dest',
        'is_account_drained', 'drain_percentage', 'amount_log', 'is_round_amount', 'is_large_amount',
        'orig_zero_balance', 'dest_zero_balance', 'both_zero_balance', 'full_transfer',
        'amount_equals_dest_new', 'suspicious_zero_dest', 'merchant_indicator',
        'hour_of_day', 'day_of_week', 'is_night', 'is_weekend'
    ]
    X_num = df[feature_cols]
    X_cat = model_state.encoder.transform(df[["type"]])
    return pd.concat(
        [
            X_num.reset_index(drop=True),
            pd.DataFrame(
                X_cat,
                columns=model_state.encoder.get_feature_names_out(["type"])
            )
        ],
        axis=1
    )


def _safe_calibrate_probability(raw_prob: float) -> float:
    """Calibrate one probability with strict validation and safe fallback."""
    raw_prob = float(np.clip(raw_prob, 0.0, 1.0))
    calibrator = model_state.calibrator
    if calibrator is None or not getattr(calibrator, "is_fitted", False):
        return raw_prob
    try:
        calibrated = calibrator.calibrate(np.array([raw_prob], dtype=float))
        calibrated = float(np.asarray(calibrated).reshape(-1)[0])
        return float(np.clip(calibrated, 0.0, 1.0))
    except Exception as e:
        print(f"[WARN] Calibration failed; using raw probability. Error: {e}")
        return raw_prob


def _load_calibration_monitoring() -> Dict[str, Any]:
    """Return calibration metrics for monitoring dashboards."""
    diagnostics_path = os.path.join(ARTIFACTS_DIR, "calibration_diagnostics.json")
    diagnostics = None
    if os.path.exists(diagnostics_path):
        try:
            with open(diagnostics_path, "r") as f:
                diagnostics = json.load(f)
        except Exception:
            diagnostics = None

    artifact_info = {
        "diagnostics_path": diagnostics_path,
        "diagnostics_available": diagnostics is not None,
        "reliability_diagram_path": os.path.join(ARTIFACTS_DIR, "reliability_diagram.png"),
        "reliability_diagram_available": os.path.exists(os.path.join(ARTIFACTS_DIR, "reliability_diagram.png"))
    }

    calibrator = model_state.calibrator
    if calibrator is None:
        return {
            "calibrator_loaded": False,
            "calibrator_method": None,
            "calibration_metrics": {},
            "diagnostics": diagnostics,
            "artifacts": artifact_info
        }

    return {
        "calibrator_loaded": bool(getattr(calibrator, "is_fitted", False)),
        "calibrator_method": getattr(calibrator, "method", None),
        "calibration_metrics": getattr(calibrator, "calibration_metrics", {}),
        "diagnostics": diagnostics,
        "artifacts": artifact_info
    }


# =============================================================================
# GLOBAL STATE
# =============================================================================

class ModelState:
    """Container for all loaded model artifacts."""
    def __init__(self):
        self.lightgbm_model = None
        self.logistic_model = None
        self.scaler = None
        self.encoder = None
        self.calibrator = None
        self.decision_layer = None
        self.feature_engineer = None
        self.explainer = None
        self.governance = None
        self.is_loaded = False
        self.load_time = None
        
        # Latency tracking
        self.latencies: List[float] = []
        
    def get_latency_stats(self) -> Dict:
        if not self.latencies:
            return {}
        return {
            'mean_ms': np.mean(self.latencies),
            'p95_ms': np.percentile(self.latencies, 95),
            'p99_ms': np.percentile(self.latencies, 99),
            'count': len(self.latencies)
        }


# Global model state
model_state = ModelState()

def load_models():
    """Load all model artifacts on startup."""
    global model_state
    
    print("[*] Loading model artifacts...")
    start_time = time.time()
    
    try:
        # Load core models
        model_state.lightgbm_model = joblib.load(LIGHTGBM_MODEL_PATH)
        print("   [OK] LightGBM model loaded")
        
        try:
            model_state.logistic_model = joblib.load(LOGISTIC_MODEL_PATH)
            print("   [OK] Logistic model loaded")
        except:
            print("   [WARN] Logistic model not found")
        
        # Load preprocessors
        try:
            model_state.scaler = joblib.load(SCALER_PATH)
            print("   [OK] Scaler loaded")
        except:
            print("   [WARN] Scaler not found")
        
        model_state.encoder = joblib.load(ENCODER_PATH)
        print("   [OK] Encoder loaded")
        
        # Load calibrator
        try:
            model_state.calibrator = ProbabilityCalibrator.load(CALIBRATOR_PATH)
            print("   [OK] Calibrator loaded")
        except:
            print("   [WARN] Calibrator not found, using raw probabilities")
        
        # Load decision layer
        try:
            model_state.decision_layer = CostBasedDecisionLayer.load(COST_THRESHOLDS_PATH)
            print("   [OK] Decision layer loaded")
        except:
            print("   [WARN] Decision layer not found, using default thresholds")
            model_state.decision_layer = CostBasedDecisionLayer()
            model_state.decision_layer.optimal_threshold = 0.5
            model_state.decision_layer.multi_thresholds = THRESHOLD_CONFIG
        
        # Load feature engineer
        try:
            model_state.feature_engineer = FeatureEngineer.load(FEATURE_PIPELINE_PATH)
            print("   [OK] Feature engineer loaded")
        except:
            print("   [WARN] Feature engineer not found")
        
        # Initialize governance
        model_state.governance = get_governance()
        
        # Try to load drift detector baseline
        try:
            model_state.governance.drift_detector = DriftDetector.load(DRIFT_BASELINE_PATH)
        except:
            print("   [WARN] Drift baseline not found")
        
        model_state.is_loaded = True
        model_state.load_time = time.time() - start_time
        
        print(f"[OK] All models loaded in {model_state.load_time:.2f}s")
        
    except Exception as e:
        print(f"[ERROR] Error loading models: {e}")
        raise


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application lifecycle."""
    # Startup
    load_models()
    yield
    # Shutdown
    if model_state.governance:
        model_state.governance.shutdown()


# =============================================================================
# FASTAPI APPLICATION
# =============================================================================

app = FastAPI(
    title=API_TITLE,
    description="""
    Transaction Fraud Detection Service.
    
    Features:
    - Real-time fraud probability prediction
    - Calibrated risk scores
    - Cost-optimized decision recommendations
    - SHAP-based explainability
    - Drift monitoring
    - Human feedback integration
    """,
    version=f"{API_VERSION}-{MODEL_VERSION}",
    lifespan=lifespan
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =============================================================================
# REQUEST/RESPONSE MODELS
# =============================================================================

class TransactionRequest(BaseModel):
    """Input schema for fraud prediction."""
    step: int = Field(..., description="Time step of transaction")
    type: str = Field(..., description="Transaction type (CASH_OUT, TRANSFER, etc.)")
    amount: float = Field(..., ge=0, description="Transaction amount")
    oldbalanceOrg: float = Field(..., ge=0, description="Origin account balance before")
    newbalanceOrig: float = Field(..., ge=0, description="Origin account balance after")
    oldbalanceDest: float = Field(..., ge=0, description="Destination account balance before")
    newbalanceDest: float = Field(..., ge=0, description="Destination account balance after")
    model: str = Field(default="lightgbm", description="Model to use (lightgbm or logistic)")
    include_explanation: bool = Field(default=False, description="Include SHAP explanation")
    transaction_id: Optional[str] = Field(default=None, description="Optional transaction ID")

    class Config:
        json_schema_extra = {
            "example": {
                "step": 1,
                "type": "TRANSFER",
                "amount": 9839.64,
                "oldbalanceOrg": 170136.0,
                "newbalanceOrig": 160296.36,
                "oldbalanceDest": 0.0,
                "newbalanceDest": 0.0,
                "model": "lightgbm",
                "include_explanation": True
            }
        }


class PredictionResponse(BaseModel):
    """Output schema for fraud prediction."""
    transaction_id: str
    model_used: str
    model_version: str
    
    # Probabilities
    fraud_probability_raw: float
    fraud_probability_calibrated: float
    
    # Decision
    risk_level: str
    recommended_action: str
    threshold_used: float
    is_fraud: bool
    requires_manual_review: bool = False
    decision_band: str = "auto"
    
    tier: Optional[str] = None
    review_type: Optional[str] = None
    review_time_minutes: Optional[float] = None
    
    # Costs
    expected_cost_approve: Optional[float] = None
    expected_cost_decline: Optional[float] = None
    
    # Explainability (optional)
    explanation: Optional[Dict] = None
    
    # Metadata
    latency_ms: float
    timestamp: str


class FeedbackRequest(BaseModel):
    """Input schema for analyst feedback."""
    transaction_id: str
    analyst_label: int = Field(..., ge=0, le=1, description="0=legitimate, 1=fraud")
    analyst_confidence: float = Field(..., ge=0, le=1)
    analyst_id: str
    feedback_reason: str = ""


class HealthResponse(BaseModel):
    """Health check response."""
    status: str
    model_version: str
    models_loaded: bool
    uptime_seconds: float
    latency_stats: Dict
    drift_status: str


class ABCompareRequest(BaseModel):
    """Input for Champion-Challenger A/B model comparison."""
    step: int = 1
    type: str
    amount: float
    oldbalanceOrg: float
    newbalanceOrig: float
    oldbalanceDest: float
    newbalanceDest: float


# =============================================================================
# API ENDPOINTS
# =============================================================================

@app.get("/", tags=["Info"])
async def root():
    """API root endpoint."""
    return {
        "service": API_TITLE,
        "version": f"{API_VERSION}-{MODEL_VERSION}",
        "status": "running"
    }


@app.get("/health", response_model=HealthResponse, tags=["Monitoring"])
async def health_check():
    """
    Health check endpoint.
    
    Returns service health status including:
    - Model loading status
    - Latency statistics
    - Drift detection status
    """
    uptime = time.time() - (model_state.load_time or time.time())
    
    drift_status = "unknown"
    if model_state.governance and model_state.governance.drift_detector.is_fitted:
        alerts = len(model_state.governance.drift_detector.alerts)
        drift_status = "healthy" if alerts == 0 else f"alerts:{alerts}"
    
    return HealthResponse(
        status="healthy" if model_state.is_loaded else "degraded",
        model_version=MODEL_VERSION,
        models_loaded=model_state.is_loaded,
        uptime_seconds=uptime,
        latency_stats=model_state.get_latency_stats(),
        drift_status=drift_status
    )


@app.post("/predict", response_model=PredictionResponse, tags=["Prediction"])
async def predict_fraud(
    request: TransactionRequest,
    background_tasks: BackgroundTasks
):
    """
    Predict fraud probability for a transaction.
    
    Returns:
    - Raw and calibrated fraud probabilities
    - Risk level classification
    - Recommended action
    - Optional SHAP explanation
    """
    start_time = time.time()
    
    if not model_state.is_loaded:
        raise HTTPException(status_code=503, detail="Models not loaded")
    
    transaction_id = request.transaction_id or str(uuid.uuid4())
    
    try:
        txn_payload = request.model_dump(include={
            "step", "type", "amount", "oldbalanceOrg", "newbalanceOrig", "oldbalanceDest", "newbalanceDest"
        })
        df_txn = _transaction_df(txn_payload)
        X_final = _prepare_lightgbm_features(df_txn)
        
        # Get model
        if request.model == "logistic" and model_state.logistic_model is not None:
            # Logistic model was trained on raw features only
            X_cat = model_state.encoder.transform(df_txn[["type"]])
            X_lr = pd.concat(
                [df_txn[RAW_NUM_COLS].reset_index(drop=True),
                 pd.DataFrame(
                     X_cat,
                     columns=model_state.encoder.get_feature_names_out(["type"])
                 )],
                axis=1
            )
            if model_state.scaler is not None:
                X_scaled = model_state.scaler.transform(X_lr)
            else:
                X_scaled = X_lr
            prob_raw = model_state.logistic_model.predict_proba(X_scaled)[0][1]
            model_used = "logistic"
        else:
            prob_raw = model_state.lightgbm_model.predict_proba(X_final)[0][1]
            model_used = "lightgbm"
        
        # Calibrate probability
        prob_calibrated = _safe_calibrate_probability(prob_raw)
        
        # Get decision (using amount-based thresholds for improved precision)
        decision = model_state.decision_layer.make_decision(
            prob_calibrated,
            request.amount,
            use_amount_based_threshold=True,
            use_tiered_review=True
        )
        
        # Generate explanation if requested
        explanation = None
        if request.include_explanation:
            # Simple rule-based explanation (SHAP would be here in full implementation)
            explanation = generate_simple_explanation(request, prob_calibrated)
        
        # Calculate latency
        latency_ms = (time.time() - start_time) * 1000
        model_state.latencies.append(latency_ms)
        if len(model_state.latencies) > 10000:
            model_state.latencies = model_state.latencies[-5000:]
        
        # Log prediction in background
        if model_state.governance:
            background_tasks.add_task(
                model_state.governance.log_and_monitor,
                transaction_id,
                request.model_dump(),
                prob_raw,
                prob_calibrated,
                decision.risk_level,
                decision.recommended_action,
                latency_ms
            )
        
        # Check latency constraint
        if latency_ms > MAX_INFERENCE_LATENCY_MS:
            print(f"[WARN] Latency exceeded: {latency_ms:.1f}ms")
        
        return PredictionResponse(
            transaction_id=transaction_id,
            model_used=model_used,
            model_version=MODEL_VERSION,
            fraud_probability_raw=round(float(prob_raw), 4),
            fraud_probability_calibrated=round(float(prob_calibrated), 4),
            risk_level=decision.risk_level,
            recommended_action=decision.recommended_action,
            threshold_used=round(float(decision.threshold_used), 3),
            is_fraud=prob_calibrated >= decision.threshold_used,
            requires_manual_review=decision.recommended_action == "manual_review",
            decision_band="manual_review" if decision.recommended_action == "manual_review" else "auto",
            tier=decision.tier,
            review_type=decision.review_type,
            review_time_minutes=decision.review_time_minutes,
            expected_cost_approve=round(decision.expected_cost_approve, 2),
            expected_cost_decline=round(decision.expected_cost_decline, 2),
            explanation=explanation,
            latency_ms=round(latency_ms, 2),
            timestamp=datetime.now().isoformat()
        )
        
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/predict/batch", tags=["Prediction"])
async def predict_batch(transactions: List[TransactionRequest]):
    """
    Batch prediction for multiple transactions.
    
    More efficient for processing multiple transactions at once.
    """
    if not model_state.is_loaded:
        raise HTTPException(status_code=503, detail="Models not loaded")
    
    if len(transactions) > 100:
        raise HTTPException(status_code=400, detail="Maximum 100 transactions per batch")
    
    results = []
    for txn in transactions:
        try:
            result = await predict_fraud(txn, BackgroundTasks())
            results.append(result.model_dump())
        except Exception as e:
            results.append({"error": str(e), "transaction_id": txn.transaction_id})
    
    return {"predictions": results, "count": len(results)}


@app.post("/predict/compare", tags=["Prediction"])
async def predict_compare(request: ABCompareRequest):
    """
    Champion-Challenger A/B comparison.
    Scores the same transaction with BOTH models (LightGBM + Logistic)
    and returns side-by-side results for live comparison dashboards.
    """
    if not model_state.is_loaded:
        raise HTTPException(status_code=503, detail="Models not loaded")

    try:
        txn_payload = request.model_dump(include={
            "step", "type", "amount", "oldbalanceOrg", "newbalanceOrig", "oldbalanceDest", "newbalanceDest"
        })
        df_txn = _transaction_df(txn_payload)
        X_final = _prepare_lightgbm_features(df_txn)

        results = {}

        # --- LightGBM ---
        t0 = time.time()
        lgb_raw = float(model_state.lightgbm_model.predict_proba(X_final)[0][1])
        lgb_latency = (time.time() - t0) * 1000
        lgb_cal = _safe_calibrate_probability(lgb_raw)
        lgb_decision = model_state.decision_layer.make_decision(
            lgb_cal, request.amount, 
            use_amount_based_threshold=True, 
            use_tiered_review=True
        )
        results["lightgbm"] = {
            "probability_raw": round(lgb_raw, 4),
            "probability_calibrated": round(lgb_cal, 4),
            "risk_level": lgb_decision.risk_level,
            "recommended_action": lgb_decision.recommended_action,
            "is_fraud": lgb_cal >= lgb_decision.threshold_used,
            "latency_ms": round(lgb_latency, 2),
        }

        # --- Logistic (trained on raw features only) ---
        if model_state.logistic_model is not None:
            t0 = time.time()
            X_cat = model_state.encoder.transform(df_txn[["type"]])
            X_lr = pd.concat(
                [df_txn[RAW_NUM_COLS].reset_index(drop=True),
                 pd.DataFrame(X_cat, columns=model_state.encoder.get_feature_names_out(["type"]))],
                axis=1
            )
            if model_state.scaler is not None:
                X_scaled = model_state.scaler.transform(X_lr)
            else:
                X_scaled = X_lr
            lr_raw = float(model_state.logistic_model.predict_proba(X_scaled)[0][1])
            lr_latency = (time.time() - t0) * 1000
            lr_cal = _safe_calibrate_probability(lr_raw)
            lr_decision = model_state.decision_layer.make_decision(
                lr_cal, request.amount, 
                use_amount_based_threshold=True, 
                use_tiered_review=True
            )
            results["logistic"] = {
                "probability_raw": round(lr_raw, 4),
                "probability_calibrated": round(lr_cal, 4),
                "risk_level": lr_decision.risk_level,
                "recommended_action": lr_decision.recommended_action,
                "is_fraud": lr_cal >= lr_decision.threshold_used,
                "latency_ms": round(lr_latency, 2),
            }
        else:
            results["logistic"] = None

        # Agreement
        both_available = results["logistic"] is not None
        agreement = (
            results["lightgbm"]["is_fraud"] == results["logistic"]["is_fraud"]
            if both_available else None
        )

        return {
            "models": results,
            "agreement": agreement,
            "champion": "lightgbm",
            "challenger": "logistic" if both_available else None,
            "timestamp": datetime.now().isoformat(),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/feedback", tags=["Feedback"])
async def submit_feedback(feedback: FeedbackRequest):
    """
    Submit analyst feedback on a prediction.
    
    Used for:
    - Correcting model predictions
    - Training data improvement
    - Model retraining triggers
    """
    collector, manager = get_feedback_system()
    
    record = collector.record_feedback(
        transaction_id=feedback.transaction_id,
        original_prediction=0.5,  # Would need to look up from logs
        original_action="unknown",
        analyst_label=feedback.analyst_label,
        analyst_confidence=feedback.analyst_confidence,
        analyst_id=feedback.analyst_id,
        feedback_reason=feedback.feedback_reason
    )
    
    # Check if retraining is needed
    recommendation = manager.should_retrain()
    
    return {
        "feedback_id": record.feedback_id,
        "status": "recorded",
        "retraining_recommendation": {
            "should_retrain": recommendation.should_retrain,
            "urgency": recommendation.urgency,
            "reasons": recommendation.reasons
        }
    }


@app.get("/feedback/summary", tags=["Feedback"])
async def get_feedback_summary():
    """Get summary of collected feedback."""
    collector, manager = get_feedback_system()
    
    return {
        "summary": collector.get_feedback_summary(),
        "retraining_recommendation": manager.should_retrain().__dict__
    }


@app.get("/model/info", tags=["Model Info"])
async def get_model_info():
    """Get information about the loaded model."""
    calibration_monitoring = _load_calibration_monitoring()
    return {
        "version": MODEL_VERSION,
        "model_type": "lightgbm",
        "is_loaded": model_state.is_loaded,
        "load_time_seconds": model_state.load_time,
        "calibrator_available": calibration_monitoring["calibrator_loaded"],
        "feature_engineer_available": model_state.feature_engineer is not None,
        "calibration": {
            "method": calibration_monitoring["calibrator_method"],
            "metrics": calibration_monitoring["calibration_metrics"]
        },
        "decision_layer": {
            "optimal_threshold": model_state.decision_layer.optimal_threshold,
            "multi_thresholds": model_state.decision_layer.multi_thresholds
        }
    }


@app.get("/model/thresholds", tags=["Model Info"])
async def get_thresholds():
    """Get current decision thresholds."""
    return model_state.decision_layer.multi_thresholds


@app.get("/model/calibration", tags=["Model Info"])
async def get_calibration_info():
    """Get calibration quality and artifact availability for monitoring."""
    return _load_calibration_monitoring()


@app.get("/monitoring/drift", tags=["Monitoring"])
async def get_drift_status():
    """Get drift detection status and alerts."""
    if not model_state.governance:
        return {"status": "not_initialized"}
    
    detector = model_state.governance.drift_detector
    
    return {
        "is_fitted": detector.is_fitted,
        "total_alerts": len(detector.alerts),
        "recent_alerts": [
            {
                "alert_id": a.alert_id,
                "timestamp": a.timestamp,
                "drift_type": a.drift_type,
                "severity": a.severity,
                "details": a.details
            }
            for a in detector.alerts[-10:]
        ]
    }


@app.get("/monitoring/latency", tags=["Monitoring"])
async def get_latency_metrics():
    """Get latency metrics."""
    return model_state.get_latency_stats()


# =============================================================================
# HELPER FUNCTIONS
# =============================================================================

def generate_simple_explanation(request: TransactionRequest, probability: float) -> Dict:
    """
    Generate a simple rule-based explanation.
    
    In production, this would use SHAP values.
    """
    risk_factors = []
    protective_factors = []
    
    # Check various risk indicators
    if request.amount > 10000:
        risk_factors.append({
            "feature": "amount",
            "value": request.amount,
            "reason": "High transaction amount"
        })
    
    if request.type in ["TRANSFER", "CASH_OUT"]:
        risk_factors.append({
            "feature": "type",
            "value": request.type,
            "reason": f"Transaction type '{request.type}' is higher risk"
        })
    
    if request.oldbalanceOrg > 0 and request.amount / request.oldbalanceOrg > 0.9:
        risk_factors.append({
            "feature": "balance_utilization",
            "value": request.amount / request.oldbalanceOrg,
            "reason": "Transaction uses most of available balance"
        })
    
    if request.oldbalanceDest == 0 and request.newbalanceDest == 0:
        risk_factors.append({
            "feature": "dest_balance",
            "value": 0,
            "reason": "Destination account has zero balance (potential new/mule account)"
        })
    
    # Protective factors
    if request.amount < 1000:
        protective_factors.append({
            "feature": "amount",
            "value": request.amount,
            "reason": "Low transaction amount"
        })
    
    if request.type in ["PAYMENT", "CASH_IN"]:
        protective_factors.append({
            "feature": "type",
            "value": request.type,
            "reason": f"Transaction type '{request.type}' is lower risk"
        })
    
    # Determine risk level
    risk_level = "HIGH" if probability > 0.7 else "MEDIUM" if probability > 0.3 else "LOW"
    
    return {
        "risk_level": risk_level,
        "fraud_probability": round(probability, 4),
        "risk_factors": risk_factors[:5],
        "protective_factors": protective_factors[:3],
        "explanation_text": f"This transaction has a {risk_level} fraud risk ({probability*100:.1f}%). " +
                           f"Identified {len(risk_factors)} risk factors and {len(protective_factors)} protective factors."
    }


# =============================================================================
# NARRATIVE EXPLANATION ENDPOINT
# =============================================================================

class NarrativeRequest(BaseModel):
    """Request for narrative explanation."""
    amount: float
    type: str
    oldbalanceOrg: float
    newbalanceOrig: float
    oldbalanceDest: float
    newbalanceDest: float
    fraud_probability: float
    risk_level: str
    step: int = 1
    explanation: Optional[Dict] = None


@app.post("/explain/narrative", tags=["Explainability"])
async def generate_narrative(request: NarrativeRequest):
    """
    Generate a human-readable natural language explanation for a fraud prediction.
    Designed for analyst dashboards — turns ML outputs into plain English.
    """
    p = request.fraud_probability
    amount = request.amount
    tx_type = request.type
    old_orig = request.oldbalanceOrg
    new_orig = request.newbalanceOrig
    old_dest = request.oldbalanceDest
    new_dest = request.newbalanceDest
    step = request.step
    hour = step % 24

    reasons = []
    score_contributions = []

    # --- Account drain detection ---
    if old_orig > 0:
        drain_pct = (amount / old_orig) * 100
        if drain_pct >= 99:
            reasons.append(
                f"the origin account was completely drained "
                f"(${old_orig:,.0f} → ${new_orig:,.0f})"
            )
            score_contributions.append(("Account Fully Drained", drain_pct / 100, "high"))
        elif drain_pct >= 80:
            reasons.append(
                f"{drain_pct:.0f}% of the origin balance was transferred "
                f"(${old_orig:,.0f} → ${new_orig:,.0f})"
            )
            score_contributions.append(("High Balance Drain", drain_pct / 100, "medium"))

    # --- Transaction type risk ---
    high_risk_types = {"TRANSFER": 0.65, "CASH_OUT": 0.55}
    if tx_type in high_risk_types:
        reasons.append(
            f"the transaction type is {tx_type}, which is a high-risk category"
        )
        score_contributions.append((f"High-Risk Type ({tx_type})", high_risk_types[tx_type], "medium"))

    # --- Zero destination balance (mule account) ---
    if old_dest == 0 and new_dest == 0:
        reasons.append(
            "the destination account shows no balance movement (possible mule/pass-through account)"
        )
        score_contributions.append(("Destination Balance Anomaly", 0.7, "high"))
    elif old_dest == 0 and new_dest > 0:
        reasons.append(
            f"the destination account was empty before receiving ${new_dest:,.0f} "
            f"(possible new or rarely-used account)"
        )
        score_contributions.append(("New Destination Account", 0.4, "medium"))

    # --- Large amount ---
    if amount > 200000:
        reasons.append(
            f"the transaction amount (${amount:,.0f}) is extremely large"
        )
        score_contributions.append(("Extreme Amount", 0.5, "medium"))
    elif amount > 50000:
        reasons.append(
            f"the transaction amount (${amount:,.0f}) is above normal thresholds"
        )
        score_contributions.append(("High Amount", 0.3, "low"))

    # --- Time of day ---
    if 22 <= hour or hour <= 5:
        reasons.append(
            f"it was initiated at an off-hours time (hour {hour} of the day)"
        )
        score_contributions.append(("Off-Hours Transaction", 0.25, "low"))

    # --- Zero balance origin before ---
    if old_orig == 0:
        reasons.append("the origin account had a zero balance before this transaction")
        score_contributions.append(("Zero Origin Balance", 0.45, "medium"))

    # --- Balance math error ---
    expected_new = old_orig - amount
    balance_discrepancy = abs(new_orig - expected_new)
    if balance_discrepancy > 1.0:
        reasons.append(
            f"there is a balance discrepancy (expected ${expected_new:,.2f}, "
            f"got ${new_orig:,.2f})"
        )
        score_contributions.append(("Balance Discrepancy", 0.6, "high"))

    # --- Round amount ---
    if amount % 1000 == 0 and amount >= 10000:
        reasons.append(
            f"the amount (${amount:,.0f}) is a suspiciously round number"
        )
        score_contributions.append(("Round Number Amount", 0.2, "low"))

    # Build the narrative
    risk_descriptor = {
        "critical": "extremely high",
        "high": "high",
        "medium": "moderate",
        "low": "low",
        "minimal": "very low",
    }.get(request.risk_level, "unknown")

    if not reasons:
        reasons.append("the combination of transaction features matches known fraud patterns")

    if len(reasons) == 1:
        reason_text = reasons[0]
    elif len(reasons) == 2:
        reason_text = f"{reasons[0]} and {reasons[1]}"
    else:
        reason_text = (
            ", ".join(reasons[:-1]) + f", and {reasons[-1]}"
        )

    narrative = (
        f"This {tx_type} transaction of ${amount:,.2f} has been assigned a "
        f"{risk_descriptor} fraud risk score of {p * 100:.1f}%. "
        f"The primary reasons are: {reason_text}. "
    )

    if p >= 0.9:
        narrative += "Immediate action is recommended — this transaction exhibits multiple strong fraud indicators."
    elif p >= 0.5:
        narrative += "Manual analyst review is advised before processing this transaction."
    elif p >= 0.2:
        narrative += "This transaction should be monitored but is likely to be legitimate."
    else:
        narrative += "This transaction appears to be legitimate with no significant risk indicators."

    return {
        "narrative": narrative,
        "risk_level": request.risk_level,
        "fraud_probability": round(p, 4),
        "key_factors": score_contributions,
        "factor_count": len(score_contributions),
        "reasons_list": reasons,
    }


# =============================================================================
# ANALYTICS ENDPOINTS
# =============================================================================

@app.get("/analytics/summary", tags=["Analytics"])
async def get_analytics_summary():
    """
    Returns aggregated analytics from the prediction log.
    Used by the frontend Analytics tab.
    """
    import os
    import json as json_mod

    log_path = os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "logs", "feedback.jsonl"
    )

    # Prediction log path
    pred_log_path = os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "logs", "predictions.jsonl"
    )

    hourly: Dict[int, Dict] = {h: {"total": 0, "fraud": 0} for h in range(24)}
    type_stats: Dict[str, Dict] = {}
    probability_buckets = [0] * 10   # 0-10%, 10-20%, ..., 90-100%
    total = 0
    fraud_total = 0
    prob_sum = 0.0

    for path in [pred_log_path]:
        if not os.path.exists(path):
            continue
        with open(path, "r") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json_mod.loads(line)
                    prob = float(rec.get("fraud_probability_calibrated", rec.get("probability", 0)))
                    is_fraud = rec.get("is_fraud", prob >= 0.5)
                    step = int(rec.get("step", 0))
                    tx_type = rec.get("type", "UNKNOWN")
                    hour = step % 24

                    total += 1
                    prob_sum += prob
                    if is_fraud:
                        fraud_total += 1

                    hourly[hour]["total"] += 1
                    if is_fraud:
                        hourly[hour]["fraud"] += 1

                    if tx_type not in type_stats:
                        type_stats[tx_type] = {"total": 0, "fraud": 0, "prob_sum": 0}
                    type_stats[tx_type]["total"] += 1
                    type_stats[tx_type]["prob_sum"] += prob
                    if is_fraud:
                        type_stats[tx_type]["fraud"] += 1

                    bucket = min(int(prob * 10), 9)
                    probability_buckets[bucket] += 1
                except Exception:
                    continue

    hourly_series = [
        {
            "hour": h,
            "total": hourly[h]["total"],
            "fraud": hourly[h]["fraud"],
            "fraud_rate": hourly[h]["fraud"] / hourly[h]["total"] if hourly[h]["total"] > 0 else 0,
        }
        for h in range(24)
    ]

    type_breakdown = [
        {
            "type": t,
            "total": v["total"],
            "fraud": v["fraud"],
            "fraud_rate": v["fraud"] / v["total"] if v["total"] > 0 else 0,
            "avg_probability": v["prob_sum"] / v["total"] if v["total"] > 0 else 0,
        }
        for t, v in type_stats.items()
    ]

    prob_distribution = [
        {
            "bucket": f"{i*10}-{(i+1)*10}%",
            "count": probability_buckets[i],
        }
        for i in range(10)
    ]

    return {
        "total_predictions": total,
        "fraud_total": fraud_total,
        "fraud_rate": fraud_total / total if total > 0 else 0,
        "avg_probability": prob_sum / total if total > 0 else 0,
        "hourly_distribution": hourly_series,
        "type_breakdown": type_breakdown,
        "probability_distribution": prob_distribution,
    }


# =============================================================================
# MAIN
# =============================================================================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)

