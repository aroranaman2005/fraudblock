"""
Feature Preparation Pipeline
=============================
Prepares features for training and testing, integrating with 
the enhanced feature engineering module.
"""

import pandas as pd
import numpy as np
import joblib
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from pathlib import Path

from src.config import (
    TRAIN_PATH, TEST_PATH, SCALER_PATH, ENCODER_PATH,
    FEATURE_PIPELINE_PATH, RAW_NUM_COLS, CAT_COLS, LABEL_COL,
    DROP_COLS, MODEL_DIR
)

from src.data_pipeline.feature_engineering import FeatureEngineer


def load_data():
    train_df = pd.read_csv(TRAIN_PATH)
    test_df = pd.read_csv(TEST_PATH)
    return train_df, test_df


def basic_feature_prep(df):
    """Basic feature preparation without advanced engineering."""
    df = df.drop(DROP_COLS, axis=1, errors="ignore")
    return df


def prepare_features_basic(use_feature_engineering=False):
    """
    Prepare features using basic or advanced feature engineering.
    
    Args:
        use_feature_engineering: If True, use advanced FeatureEngineer
    
    Returns:
        X_train, X_test, y_train, y_test, feature_names
    """
    train_df, test_df = load_data()
    
    # Basic preprocessing
    train_df = basic_feature_prep(train_df)
    test_df = basic_feature_prep(test_df)
    
    # Split features and labels
    y_train = train_df[LABEL_COL]
    y_test = test_df[LABEL_COL]
    X_train = train_df.drop(LABEL_COL, axis=1)
    X_test = test_df.drop(LABEL_COL, axis=1)
    
    if use_feature_engineering:
        # Advanced feature engineering done only if the use_feature_engineering is set true
        feature_engineer = FeatureEngineer()
        X_train_engineered = feature_engineer.fit_transform(X_train)
        X_test_engineered = feature_engineer.transform(X_test)
        
        # Save feature pipeline
        joblib.dump(feature_engineer, FEATURE_PIPELINE_PATH)
        
        # Get all columns
        num_cols = [col for col in X_train_engineered.columns if col not in CAT_COLS]
        cat_cols = [col for col in CAT_COLS if col in X_train_engineered.columns]
    else:
        X_train_engineered = X_train
        X_test_engineered = X_test
        cat_cols = CAT_COLS
        num_cols = [col for col in X_train.columns if col not in cat_cols]
    
    # Encode categorical features
    encoder = OneHotEncoder(handle_unknown="ignore", sparse_output=False)
    
    if cat_cols and any(col in X_train_engineered.columns for col in cat_cols):
        valid_cat_cols = [col for col in cat_cols if col in X_train_engineered.columns]
        X_train_cat = encoder.fit_transform(X_train_engineered[valid_cat_cols])
        X_test_cat = encoder.transform(X_test_engineered[valid_cat_cols])
        cat_feature_names = list(encoder.get_feature_names_out(valid_cat_cols))
    else:
        X_train_cat = np.array([]).reshape(len(X_train_engineered), 0)
        X_test_cat = np.array([]).reshape(len(X_test_engineered), 0)
        cat_feature_names = []
        valid_cat_cols = []
    
    # Get numerical features
    num_cols_final = [col for col in X_train_engineered.columns if col not in valid_cat_cols]
    X_train_num = X_train_engineered[num_cols_final].values
    X_test_num = X_test_engineered[num_cols_final].values
    
    # Combine numerical and categorical features
    X_train_combined = np.hstack([X_train_num, X_train_cat]) if X_train_cat.shape[1] > 0 else X_train_num
    X_test_combined = np.hstack([X_test_num, X_test_cat]) if X_test_cat.shape[1] > 0 else X_test_num
    
    feature_names = num_cols_final + cat_feature_names
    
    # Scale features
    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train_combined)
    X_test_scaled = scaler.transform(X_test_combined)
    
    # Save artifacts
    joblib.dump(scaler, SCALER_PATH)
    joblib.dump(encoder, ENCODER_PATH)
    
    print(f"Train features shape: {X_train_scaled.shape}")
    print(f"Test features shape:  {X_test_scaled.shape}")
    print(f"Feature names: {len(feature_names)}")
    
    return X_train_scaled, X_test_scaled, y_train, y_test, feature_names


def prepare_features_for_inference(df, scaler=None, encoder=None, feature_engineer=None):
    """
    Prepare features for inference on new data.
    
    Args:
        df: DataFrame with transaction data
        scaler: Pre-fitted scaler (loads from disk if None)
        encoder: Pre-fitted encoder (loads from disk if None)
        feature_engineer: Pre-fitted feature engineer (loads from disk if None)
    
    Returns:
        Scaled feature array ready for model prediction
    """
    # Load artifacts if not provided
    if scaler is None:
        scaler = joblib.load(SCALER_PATH)
    if encoder is None:
        encoder = joblib.load(ENCODER_PATH)
    if feature_engineer is None and Path(FEATURE_PIPELINE_PATH).exists():
        feature_engineer = joblib.load(FEATURE_PIPELINE_PATH)
    
    # Basic preprocessing
    df_processed = basic_feature_prep(df.copy())
    
    # Remove label if present
    if LABEL_COL in df_processed.columns:
        df_processed = df_processed.drop(LABEL_COL, axis=1)
    
    # Apply feature engineering if available
    if feature_engineer is not None:
        df_engineered = feature_engineer.transform(df_processed)
    else:
        df_engineered = df_processed
    
    # Get columns that were used during training
    try:
        valid_cat_cols = [col for col in encoder.feature_names_in_ if col in df_engineered.columns]
    except AttributeError:
        valid_cat_cols = [col for col in CAT_COLS if col in df_engineered.columns]
    
    # Encode categorical
    if valid_cat_cols:
        X_cat = encoder.transform(df_engineered[valid_cat_cols])
        cat_feature_names = list(encoder.get_feature_names_out(valid_cat_cols))
    else:
        X_cat = np.array([]).reshape(len(df_engineered), 0)
        cat_feature_names = []
    
    # Get numerical
    num_cols = [col for col in df_engineered.columns if col not in valid_cat_cols]
    X_num = df_engineered[num_cols].values
    
    # Combine
    X_combined = np.hstack([X_num, X_cat]) if X_cat.shape[1] > 0 else X_num
    
    # Scale
    X_scaled = scaler.transform(X_combined)
    
    feature_names = num_cols + cat_feature_names
    
    return X_scaled, feature_names


if __name__ == "__main__":
    # Run basic feature preparation
    print("Preparing features with basic engineering...")
    X_train, X_test, y_train, y_test, features = prepare_features_basic(
        use_feature_engineering=False
    )
    print(f"\nCompleted. Total features: {len(features)}")