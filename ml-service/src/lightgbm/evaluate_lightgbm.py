import pandas as pd
import joblib
from sklearn.metrics import roc_auc_score, precision_score, recall_score, classification_report

from src.config import TEST_PATH, LIGHTGBM_MODEL_PATH

test_df = pd.read_csv(TEST_PATH)

LABEL_COL = "isFraud"
DROP_COLS = ["nameOrig", "nameDest"]

test_df = test_df.drop(DROP_COLS, axis=1, errors="ignore")

X_test = test_df.drop(LABEL_COL, axis=1)
y_test = test_df[LABEL_COL]

X_test = pd.get_dummies(X_test, columns=["type"], drop_first=True)

model = joblib.load(LIGHTGBM_MODEL_PATH)

y_pred = model.predict(X_test)
y_prob = model.predict_proba(X_test)[:, 1]

print("\n📊 LIGHTGBM EVALUATION\n")
print("ROC-AUC    :", roc_auc_score(y_test, y_prob))
print("Precision  :", precision_score(y_test, y_pred))
print("Recall     :", recall_score(y_test, y_pred))

print("\nClassification Report:")
print(classification_report(y_test, y_pred))