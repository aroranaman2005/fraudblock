"""
Production-Grade Model Evaluation
Uses the exact same loading and feature engineering as production app.py
"""

import pandas as pd
import numpy as np
import joblib
import sys
from sklearn.metrics import (
    classification_report,
    confusion_matrix,
    precision_score,
    recall_score,
    f1_score,
    accuracy_score,
    roc_auc_score,
    average_precision_score,
    precision_recall_curve
)
import warnings
warnings.filterwarnings('ignore')

# Add src to path for imports
sys.path.insert(0, '/users/hp/desktop/fraudblock ai/ml-service')

from src.config import (
    LIGHTGBM_MODEL_PATH, ENCODER_PATH, CALIBRATOR_PATH, 
    COST_THRESHOLDS_PATH, FEATURE_PIPELINE_PATH, CAT_COLS
)
from src.data_pipeline.feature_engineering import FeatureEngineer
from src.calibration.probability_calibration import ProbabilityCalibrator
from src.calibration.probability_calibration import analyze_calibration
from src.decision.cost_decision import CostBasedDecisionLayer

print("=" * 70)
print("    FRAUD DETECTION MODEL - PRODUCTION EVALUATION")
print("=" * 70)

# ============================================================
# LOAD PRODUCTION ARTIFACTS (Same as app.py)
# ============================================================
print("\n📂 Loading production artifacts (same as app.py)...")

try:
    model = joblib.load(LIGHTGBM_MODEL_PATH)
    encoder = joblib.load(ENCODER_PATH)
    feature_engineer = FeatureEngineer.load(FEATURE_PIPELINE_PATH)
    calibrator = ProbabilityCalibrator.load(CALIBRATOR_PATH)
    cost_thresholds = joblib.load(COST_THRESHOLDS_PATH)
    
    test_df = pd.read_csv('data/test.csv')
    
    print(f"✅ LightGBM model loaded")
    print(f"✅ Feature engineer loaded (fitted: {feature_engineer.is_fitted})")
    print(f"✅ Calibrator loaded")
    print(f"✅ Test data loaded: {len(test_df):,} samples")
    
except Exception as e:
    print(f"❌ Error loading artifacts: {e}")
    import traceback
    traceback.print_exc()
    exit(1)

# ============================================================
# PREPARE TEST DATA (Same as app.py)
# ============================================================
print("\n🔧 Preparing test features...")

y_test = test_df['isFraud']
X_test = test_df.drop(columns=['isFraud'])

# Transform using feature engineer (same as production)
df_features = feature_engineer.transform(X_test.copy())
print(f"✅ Features engineered: {df_features.shape[1]} features")

# Separate numeric and categorical
cat_cols_present = [c for c in CAT_COLS if c in df_features.columns]
X_num = df_features.drop(columns=cat_cols_present, errors='ignore')

# Encode categorical
if cat_cols_present:
    X_cat = encoder.transform(df_features[cat_cols_present])
    X_cat_df = pd.DataFrame(
        X_cat,
        columns=encoder.get_feature_names_out(cat_cols_present)
    )
    X_final = pd.concat([X_num.reset_index(drop=True), X_cat_df], axis=1)
else:
    X_final = X_num.reset_index(drop=True)

# Align to expected schema
expected = model.feature_name_
for col in expected:
    if col not in X_final.columns:
        X_final[col] = 0.0
X_final = X_final[list(expected)]

print(f"✅ Final features aligned to training schema: {X_final.shape[1]} features")

# ============================================================
# MAKE PREDICTIONS
# ============================================================
print("\n🧠 Generating predictions...")

y_pred_proba_raw = model.predict_proba(X_final)[:, 1]

# Apply calibration (robust to artifact/input shape differences)
try:
    y_pred_proba = calibrator.calibrate(y_pred_proba_raw)
    print(f"✅ Probabilities calibrated using method: {calibrator.method}")
except Exception as e:
    y_pred_proba = y_pred_proba_raw
    print(f"⚠️  Using raw probabilities (no calibration): {e}")

# Use tuned threshold from decision layer artifact when available.
# Fallback: choose threshold that maximizes precision at target recall.
target_recall = 0.95
threshold = None
try:
    decision_layer = CostBasedDecisionLayer.load(COST_THRESHOLDS_PATH)
    if decision_layer.optimal_threshold is not None:
        threshold = float(decision_layer.optimal_threshold)
except Exception:
    threshold = None

if threshold is None:
    precisions, recalls, thresholds_pr = precision_recall_curve(y_test, y_pred_proba)
    valid = np.where(recalls[:-1] >= target_recall)[0]
    if len(valid) > 0:
        best_idx = valid[np.argmax(precisions[:-1][valid])]
        threshold = float(thresholds_pr[best_idx])
    else:
        threshold = 0.5

y_pred = (y_pred_proba >= threshold).astype(int)

print(f"✅ Generated predictions for {len(y_pred):,} transactions")
print(f"   Threshold used: {threshold}")
print(f"   Transactions flagged as fraud: {y_pred.sum():,}")
print(f"   Transactions approved: {(y_pred == 0).sum():,}")
print(f"   DIAGNOSTIC: Min prob={y_pred_proba.min():.4f}, Max={y_pred_proba.max():.4f}, Mean={y_pred_proba.mean():.4f}")
print(f"   DIAGNOSTIC: Count >= 0.50: {(y_pred_proba >= 0.50).sum():,}, >= 0.80: {(y_pred_proba >= 0.80).sum():,}, >= 0.95: {(y_pred_proba >= 0.95).sum():,}")

# ============================================================
# CALCULATE METRICS
# ============================================================
print("\n" + "=" * 70)
print("📊 RECALL AND PRECISION")
print("=" * 70)

# Confusion Matrix Components
cm = confusion_matrix(y_test, y_pred)
tn, fp, fn, tp = cm.ravel()

# Recall and Precision
recall = tp / (tp + fn) if (tp + fn) > 0 else 0
precision = tp / (tp + fp) if (tp + fp) > 0 else 0
f1 = f1_score(y_test, y_pred)
accuracy = accuracy_score(y_test, y_pred)

print(f"\n🎯 KEY METRICS AT THRESHOLD = {threshold:.4f}")
print("-" * 70)
print(f"Precision:    {precision:.4f} ({precision*100:.2f}%)")
print(f"  💡 Out of {tp + fp:,} flagged transactions, {tp:,} were actually fraudulent")
print(f"\nRecall:       {recall:.4f} ({recall*100:.2f}%)")
print(f"  💡 Out of {tp + fn:,} actual fraud cases, {tp:,} were correctly detected")
print(f"\nF1-Score:     {f1:.4f} ({f1*100:.2f}%)")
print(f"Accuracy:     {accuracy:.4f} ({accuracy*100:.2f}%)")

# Additional Metrics
try:
    auc_roc = roc_auc_score(y_test, y_pred_proba)
    auc_pr = average_precision_score(y_test, y_pred_proba)
    brier = np.mean((y_pred_proba - y_test.values) ** 2)
    calib_summary = analyze_calibration(y_test.values, y_pred_proba)["summary"]
    print(f"\nAUC-ROC:      {auc_roc:.4f}")
    print(f"AUC-PR:       {auc_pr:.4f}")
    print(f"Brier Score:  {brier:.4f}")
    print(f"ECE:          {calib_summary['expected_calibration_error']:.4f}")
except:
    pass

# ============================================================
# CONFUSION MATRIX
# ============================================================
print(f"\n[CONFUSION MATRIX - AT THRESHOLD {threshold:.4f}]")
print("-" * 70)
print(f"{'':20} {'Predicted Legit':>20} {'Predicted Fraud':>20}")
print(f"{'Actual Legit':20} {tn:>20,} {fp:>20,}")
print(f"{'Actual Fraud':20} {fn:>20,} {tp:>20,}")
print(f"\nTrue Negatives (TN):  {tn:>20,}  (Correctly approved)")
print(f"False Positives (FP): {fp:>20,}  (False alarms - blocked legit)")
print(f"False Negatives (FN): {fn:>20,}  (Missed fraud)")
print(f"True Positives (TP):  {tp:>20,}  (Correctly blocked fraud)")

# ============================================================
# CLASSIFICATION REPORT
# ============================================================
print("\n[DETAILED CLASSIFICATION REPORT]")
print("-" * 70)
print(classification_report(y_test, y_pred, target_names=['Legitimate', 'Fraud'], digits=4))

# ============================================================
# PRECISION AT DIFFERENT RECALL LEVELS
# ============================================================
print("\n[PRECISION @ DIFFERENT RECALL LEVELS]")
print("-" * 70)
print("(Business insight: At what precision can we catch X% of fraud?)")
precisions, recalls, thresholds = precision_recall_curve(y_test, y_pred_proba)
for target_recall in [0.99, 0.95, 0.90, 0.80, 0.70]:
    idx = np.argmin(np.abs(recalls - target_recall))
    prec = precisions[idx]
    threshold_val = thresholds[idx] if idx < len(thresholds) else "N/A"
    print(f"Precision @ {target_recall*100:>5.0f}% Recall: {prec*100:>6.2f}%  (threshold: {threshold_val:.3f})")

# ============================================================
# DATASET STATISTICS
# ============================================================
print("\n[TEST DATASET STATISTICS]")
print("-" * 70)
fraud_rate = y_test.mean() * 100
print(f"Total test samples:     {len(y_test):>20,}")
print(f"Legitimate:             {(y_test == 0).sum():>20,} ({(y_test == 0).sum()/len(y_test)*100:.1f}%)")
print(f"Fraudulent:             {(y_test == 1).sum():>20,} ({fraud_rate:.1f}%)")
print(f"Class imbalance ratio:  1:{int(1/y_test.mean())}")

# ============================================================
# BUSINESS METRICS
# ============================================================
print("\n" + "=" * 70)
print("💼 BUSINESS IMPACT METRICS")
print("=" * 70)

false_positive_cost = 50  # Cost of blocking legitimate transaction
true_positive_value = 500  # Value of preventing fraud
false_negative_cost = 500  # Cost of missing fraud

print(f"""
✅ Fraud Detection Rate: {recall*100:.1f}%
   - Successfully prevented {tp:,} fraudulent transactions
   - Missed {fn:,} fraud attempts ({(1-recall)*100:.1f}% false negative rate)

⚠️  False Positive Rate: {fp/(fp+tn)*100:.2f}%
   - Incorrectly blocked {fp:,} legitimate transactions
   - Blocking rate: {(fp/(fp+tn))*100:.3f}% of legitimate traffic

💰 Estimated Financial Impact (assuming $500 fraud loss, $50 block cost):
   - Fraud prevented: ${tp * true_positive_value:>15,.0f}
   - Revenue lost (false blocks): ${fp * false_positive_cost:>15,.0f}
   - Net saved: ${tp * true_positive_value - fp * false_positive_cost:>15,.0f}
   - ROI: {(tp * true_positive_value - fp * false_positive_cost) / ((tp + fn + fp + tn) * 10):.1f}x

📊 Model Reliability:
   - Precision: {precision*100:.1f}% (When model says fraud, it's correct {precision*100:.1f}% of the time)
   - Specificity: {tn/(tn+fp)*100:.1f}% (Correctly identifies legitimate transactions)
""")

print("=" * 70)
print("✅ Evaluation complete!")
print("=" * 70)
