import pandas as pd
import joblib
from sklearn.metrics import (
    roc_auc_score,
    precision_score,
    recall_score,
    classification_report
)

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
y_pred = (y_prob >= 0.5).astype(int)

print("\n📊 LOGISTIC REGRESSION EVALUATION\n")

print("ROC-AUC   :", roc_auc_score(y_test, y_prob))
print("Precision :", precision_score(y_test, y_pred))
print("Recall    :", recall_score(y_test, y_pred))

print("\nClassification Report:")
print(classification_report(y_test, y_pred))
