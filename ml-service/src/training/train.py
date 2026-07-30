"""
Training Pipeline for Fraud Detection
======================================
Loads data, engineers features, trains a LightGBM model,
and saves the model + encoder for the API service.
"""

import pandas as pd
import joblib
import json
import time
import os
from datetime import datetime

from sklearn.model_selection import train_test_split
from sklearn.preprocessing import OneHotEncoder
from sklearn.metrics import roc_auc_score, precision_score, recall_score, f1_score
import lightgbm as lgb
import warnings
warnings.filterwarnings("ignore")

from src.config import (
    TRAIN_PATH, TEST_PATH, MODEL_DIR,
    LIGHTGBM_MODEL_PATH, ENCODER_PATH,
    CAT_COLS, LABEL_COL, DROP_COLS,
    MODEL_VERSION
)
from src.data_pipeline.feature_engineering import FeatureEngineer


def train():
    """Run the full training pipeline end-to-end."""
    print("=" * 50)
    print("TRAINING FRAUD DETECTION MODEL")
    print("=" * 50)
    start = time.time()

    # 1. Load data
    train_df = pd.read_csv(TRAIN_PATH)
    test_df = pd.read_csv(TEST_PATH)
    print(f"Train: {train_df.shape} | Test: {test_df.shape}")
    print(f"Fraud rate: train={train_df[LABEL_COL].mean():.4f} test={test_df[LABEL_COL].mean():.4f}")

    # 2. Drop unused columns and split labels
    for col in DROP_COLS:
        if col in train_df.columns:
            train_df = train_df.drop(col, axis=1)
            test_df = test_df.drop(col, axis=1)

    y_train = train_df.pop(LABEL_COL).copy()
    y_test = test_df.pop(LABEL_COL).copy()

    # 3. Feature engineering
    fe = FeatureEngineer()
    X_train = fe.fit_transform(train_df)
    X_test = fe.transform(test_df)

    # Drop name columns
    for col in [c for c in X_train.columns if "name" in c.lower()]:
        X_train = X_train.drop(col, axis=1)
        X_test = X_test.drop(col, axis=1)

    # 4. Encode categoricals
    encoder = OneHotEncoder(handle_unknown="ignore", sparse_output=False)
    X_train_cat = encoder.fit_transform(X_train[CAT_COLS])
    X_test_cat = encoder.transform(X_test[CAT_COLS])
    cat_names = encoder.get_feature_names_out(CAT_COLS).tolist()

    X_train = X_train.drop(columns=CAT_COLS).reset_index(drop=True)
    X_test = X_test.drop(columns=CAT_COLS).reset_index(drop=True)
    X_train = pd.concat([X_train, pd.DataFrame(X_train_cat, columns=cat_names)], axis=1)
    X_test = pd.concat([X_test, pd.DataFrame(X_test_cat, columns=cat_names)], axis=1)

    # Keep only common columns
    common = [c for c in X_train.columns if c in X_test.columns]
    X_train, X_test = X_train[common], X_test[common]
    print(f"Features: {len(common)}")

    joblib.dump(encoder, ENCODER_PATH)

    # 5. Split for validation
    X_train, X_val, y_train, y_val = train_test_split(
        X_train, y_train, test_size=0.2, stratify=y_train, random_state=42
    )

    # 6. Train LightGBM
    scale_pos_weight = (len(y_train) - y_train.sum()) / y_train.sum()
    print(f"Scale pos weight: {scale_pos_weight:.2f}")

    model = lgb.LGBMClassifier(
        n_estimators=500, learning_rate=0.05, max_depth=6,
        num_leaves=31, subsample=0.8, colsample_bytree=0.8,
        min_child_samples=20, scale_pos_weight=scale_pos_weight,
        random_state=42, verbose=-1
    )
    model.fit(
        X_train, y_train,
        eval_set=[(X_val, y_val)],
        eval_metric="auc",
        callbacks=[lgb.early_stopping(50), lgb.log_evaluation(100)]
    )

    # 7. Evaluate
    y_prob = model.predict_proba(X_test)[:, 1]
    y_pred = model.predict(X_test)
    print(f"\nROC-AUC: {roc_auc_score(y_test, y_prob):.4f}")
    print(f"Precision: {precision_score(y_test, y_pred):.4f}")
    print(f"Recall: {recall_score(y_test, y_pred):.4f}")
    print(f"F1: {f1_score(y_test, y_pred):.4f}")

    # 8. Save
    joblib.dump(model, LIGHTGBM_MODEL_PATH)
    with open(os.path.join(MODEL_DIR, "model_registry.json"), "w") as f:
        json.dump({
            "version": MODEL_VERSION,
            "trained_at": datetime.now().isoformat(),
            "features": len(common),
            "estimators": model.n_estimators_,
            "roc_auc": round(float(roc_auc_score(y_test, y_prob)), 4)
        }, f, indent=2)

    elapsed = time.time() - start
    print(f"\nModel saved to {LIGHTGBM_MODEL_PATH}")
    print(f"Total time: {elapsed:.1f}s")
    print("=" * 50)


if __name__ == "__main__":
    train()
