import pandas as pd
import joblib
import numpy as np
from sklearn.metrics import precision_score, recall_score

from src.config import TEST_PATH, LIGHTGBM_MODEL_PATH

test_df = pd.read_csv(TEST_PATH)

LABEL_COL = "isFraud"
DROP_COLS = ["nameOrig", "nameDest"]

test_df = test_df.drop(DROP_COLS, axis=1, errors="ignore")

y_test = test_df[LABEL_COL]
X_test = test_df.drop(LABEL_COL, axis=1)

encoder = joblib.load("model/encoder.pkl")
model = joblib.load(LIGHTGBM_MODEL_PATH)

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

y_prob = model.predict_proba(X_final)[:, 1]

print("Threshold | Precision | Recall")
print("--------------------------------")

best_threshold = None

TARGET_RECALL = 0.70
MIN_PRECISION = 0.30

for t in np.arange(0.05, 1.00, 0.05):
    y_pred = (y_prob >= t).astype(int)

    if y_pred.sum() == 0:
        continue

    precision = precision_score(y_test, y_pred)
    recall = recall_score(y_test, y_pred)

    print(f"{t:8.2f} | {precision:9.3f} | {recall:6.3f}")

    if recall >= TARGET_RECALL and precision >= MIN_PRECISION:
        best_threshold = t

joblib.dump(best_threshold, "model/lightgbm_threshold.pkl")

print("\nSuggested LightGBM threshold:", best_threshold)
