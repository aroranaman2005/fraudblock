"""
Feature Engineering Pipeline for Fraud Detection (Simplified)
============================================================
Provides simple derived features based on single-transaction 
data without maintaining state or history.
"""

import pandas as pd
import numpy as np

# A fallback constant in case config is not fully set up
import os
from src.config import MODEL_DIR
FEATURE_PIPELINE_PATH = os.path.join(MODEL_DIR, "feature_pipeline.pkl") if 'MODEL_DIR' in globals() else "model/feature_pipeline.pkl"


class FeatureEngineer:
    """
    Simplified feature engineer that computes basic derived 
    features without needing historical transaction data.
    """
    
    def __init__(self):
        self.is_fitted = True # Always considered fitted in basic mode
        
    def fit(self, df: pd.DataFrame, user_col: str = "nameOrig") -> 'FeatureEngineer':
        return self
        
    def transform(self, df: pd.DataFrame, user_col: str = "nameOrig") -> pd.DataFrame:
        df = df.copy()
        
        # 1. Balance-based features
        df['balance_diff_orig'] = df['newbalanceOrig'] - df['oldbalanceOrg']
        df['balance_diff_dest'] = df['newbalanceDest'] - df['oldbalanceDest']
        
        df['balance_ratio_orig'] = np.where(
            df['oldbalanceOrg'] > 0, df['newbalanceOrig'] / df['oldbalanceOrg'], 0
        )
        df['balance_ratio_dest'] = np.where(
            df['oldbalanceDest'] > 0, df['newbalanceDest'] / df['oldbalanceDest'], 0
        )
        
        df['amount_to_old_balance_ratio'] = np.where(
            df['oldbalanceOrg'] > 0, df['amount'] / df['oldbalanceOrg'], df['amount'] / (df['amount'] + 1)
        )
        
        # 2. Anomaly indicators
        df['is_round_amount'] = ((df['amount'] % 1000 == 0) | (df['amount'] % 500 == 0)).astype(int)
        df['is_high_amount'] = (df['amount'] > 200000).astype(int)
        df['is_zero_balance_orig'] = (df['oldbalanceOrg'] == 0).astype(int)
        df['is_zero_balance_dest'] = (df['oldbalanceDest'] == 0).astype(int)
        df['amount_matches_balance'] = (np.abs(df['amount'] - df['oldbalanceOrg']) < 0.01).astype(int)
        
        expected_new_balance = df['oldbalanceOrg'] - df['amount']
        df['balance_error_orig'] = np.abs(df['newbalanceOrig'] - expected_new_balance)
        
        # 3. Time features
        if 'step' in df.columns:
            df['hour_of_day'] = df['step'] % 24
            df['day_of_week'] = (df['step'] // 24) % 7
            df['is_weekend'] = (df['day_of_week'] >= 5).astype(int)
            df['is_night_transaction'] = ((df['hour_of_day'] >= 22) | (df['hour_of_day'] <= 6)).astype(int)
        else:
            df['hour_of_day'] = 0
            df['day_of_week'] = 0
            df['is_weekend'] = 0
            df['is_night_transaction'] = 0
            
        # 4. Risk mapping
        type_risk_map = {'CASH_OUT': 0.8, 'TRANSFER': 0.7, 'CASH_IN': 0.1, 'DEBIT': 0.2, 'PAYMENT': 0.1}
        if 'type' in df.columns:
            df['type_risk_weight'] = df['type'].map(type_risk_map).fillna(0.5)
        else:
            df['type_risk_weight'] = 0.5
            
        df['log_amount'] = np.log1p(df['amount'])
        
        # 5. Balance utilization
        df['balance_utilization'] = np.where(df['oldbalanceOrg'] > 0, df['amount'] / df['oldbalanceOrg'], 1.0).clip(0, 10)
        
        return df

    def fit_transform(self, df: pd.DataFrame, user_col: str = "nameOrig") -> pd.DataFrame:
        return self.transform(df)

    def save(self, path: str = FEATURE_PIPELINE_PATH):
        # We don't need to save anything as we have no state,
        # but the interface requires it.
        print(f"[INFO] Feature pipeline skipped saving (stateless) to {path}")
    
    @classmethod
    def load(cls, path: str = FEATURE_PIPELINE_PATH) -> 'FeatureEngineer':
        print(f"[INFO] Feature pipeline skipped loading (stateless) from {path}")
        return cls()