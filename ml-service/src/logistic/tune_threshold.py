import os
import pandas as pd
import joblib
import numpy as np
from sklearn.metrics import precision_score, recall_score

from src.config import TEST_PATH, SCALER_PATH, LOGISTIC_MODEL_PATH

test_df = pd.read_csv(TEST_PATH)

LABEL_COL = "isFraud"
DROP_COLS = ["nameOrig", "nameDest"]

test_df = test_df.drop(DROP_COLS, axis=1, errors="ignore")

y_test = test_df[LABEL_COL]
X_test = test_df.drop(LABEL_COL, axis=1)

encoder = joblib.load("model/encoder.pkl")
scaler = joblib.load(SCALER_PATH)
model = joblib.load(LOGISTIC_MODEL_PATH)

NUM_COLS = [
    "step",
    "amount",
    "oldbalanceOrg",
    "newbalanceOrig",
    "oldbalanceDest",
    "newbalanceDest"
]

X_num = X_test[NUM_COLS]
X_cat = encoder.transform(X_test[["type"]])

X_final = pd.concat(
    [
        X_num.reset_index(drop=True),
        pd.DataFrame(
            X_cat,
            columns=encoder.get_feature_names_out(["type"])
        )
    ],
    axis=1
)

X_test_scaled = scaler.transform(X_final)
y_prob = model.predict_proba(X_test_scaled)[:, 1]

print("Threshold | Precision | Recall")
print("--------------------------------")

best_threshold = 0.5  # ✅ guaranteed fallback

TARGET_RECALL = 0.80
MIN_PRECISION = 0.15

for t in np.arange(0.05, 1.00, 0.05):
    y_pred = (y_prob >= t).astype(int)

    if y_pred.sum() == 0:
        continue

    precision = precision_score(y_test, y_pred)
    recall = recall_score(y_test, y_pred)

    print(f"{t:8.2f} | {precision:9.3f} | {recall:6.3f}")

    if recall >= TARGET_RECALL and precision >= MIN_PRECISION:
        best_threshold = t
        break

os.makedirs("model", exist_ok=True)
joblib.dump(best_threshold, "model/logistic_threshold.pkl")

print("\nSaved Logistic threshold:", best_threshold)
print("Saved at:", os.path.abspath("model/logistic_threshold.pkl"))
