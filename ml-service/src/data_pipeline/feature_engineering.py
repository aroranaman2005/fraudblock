"""
Feature Engineering Pipeline for Fraud Detection
============================================================
- Behavioral and velocity features using rolling windows
- User-relative normalization for anomaly detection
- Feature stability, schema enforcement, and unseen category handling
"""

import pandas as pd
import numpy as np
import joblib
from typing import Dict, List, Optional, Tuple
from dataclasses import dataclass
from scipy import stats
import warnings
warnings.filterwarnings('ignore')

from src.config import (
    RAW_NUM_COLS, CAT_COLS, VALID_TRANSACTION_TYPES,
    FEATURE_STATS_PATH, USER_PROFILES_PATH, FEATURE_PIPELINE_PATH,
    HIGH_VALUE_THRESHOLD
)

@dataclass
class FeatureStats:
    """Store statistics for feature engineering consistency"""
    feature_means: Dict[str, float]
    feature_stds: Dict[str, float]
    feature_mins: Dict[str, float]
    feature_maxs: Dict[str, float]
    user_profiles: Dict[str, Dict]
    training_columns: List[str]


class FeatureEngineer:
    """
    Feature engineering pipeline for fraud detection.
    
    Features implemented:
    1. Balance-based features (ratios, differences)
    2. Velocity features (rolling windows for transaction counts and amounts)
    3. User-relative normalization (z-scores, percentiles relative to user history)
    4. Anomaly indicators (round amounts, zero balances, etc.)
    5. Time-based features
    """
    
    def __init__(self):
        self.feature_stats: Optional[FeatureStats] = None
        self.is_fitted = False
        self.user_profiles: Dict[str, Dict] = {}
        
    def fit(self, df: pd.DataFrame, user_col: str = "nameOrig") -> 'FeatureEngineer':
        """
        Fit the feature engineering pipeline on training data.
        Computes statistics needed for consistent transformation.
        
        Args:
            df: Training DataFrame with raw features
            user_col: Column identifying users for user-relative features
            
        Returns:
            self for method chaining
        """
        print("Fitting feature engineering pipeline...")
        
        # Store user profiles for user-relative normalization
        if user_col in df.columns:
            self.user_profiles = self._compute_user_profiles(df, user_col)
        
        # Engineer features on training data
        df_features = self._engineer_base_features(df.copy())
        
        # Compute and store feature statistics
        numeric_cols = df_features.select_dtypes(include=[np.number]).columns.tolist()
        
        self.feature_stats = FeatureStats(
            feature_means={col: df_features[col].mean() for col in numeric_cols},
            feature_stds={col: df_features[col].std() for col in numeric_cols},
            feature_mins={col: df_features[col].min() for col in numeric_cols},
            feature_maxs={col: df_features[col].max() for col in numeric_cols},
            user_profiles=self.user_profiles,
            training_columns=df_features.columns.tolist()
        )
        
        self.is_fitted = True
        print(f"Feature pipeline fitted with {len(numeric_cols)} numeric features")
        
        return self
    
    def transform(self, df: pd.DataFrame, user_col: str = "nameOrig") -> pd.DataFrame:
        """
        Transform data using fitted statistics for consistency.
        
        Args:
            df: DataFrame to transform
            user_col: Column identifying users
            
        Returns:
            DataFrame with engineered features
        """
        if not self.is_fitted:
            raise ValueError("Feature engineer not fitted. Call fit() first.")
        
        df_transformed = self._engineer_base_features(df.copy())
        
        # Add user-relative features if user column exists
        if user_col in df.columns:
            df_transformed = self._add_user_relative_features(df_transformed, df[user_col])
        
        # Ensure schema consistency
        df_transformed = self._enforce_schema(df_transformed)
        
        return df_transformed
    
    def fit_transform(self, df: pd.DataFrame, user_col: str = "nameOrig") -> pd.DataFrame:
        """Fit and transform in one step."""
        self.fit(df, user_col)
        return self.transform(df, user_col)
    
    def _compute_user_profiles(self, df: pd.DataFrame, user_col: str) -> Dict[str, Dict]:
        """
        Compute per-user statistics for normalization.
        
        For each user, stores:
        - Mean transaction amount
        - Std of transaction amount
        - Transaction count
        - Typical balance levels
        """
        profiles = {}
        
        user_groups = df.groupby(user_col)
        
        for user, group in user_groups:
            profiles[user] = {
                'amount_mean': group['amount'].mean(),
                'amount_std': group['amount'].std() if len(group) > 1 else group['amount'].mean() * 0.5,
                'amount_median': group['amount'].median(),
                'txn_count': len(group),
                'avg_balance': group['oldbalanceOrg'].mean(),
                'transaction_types': group['type'].value_counts().to_dict() if 'type' in group else {}
            }
        
        return profiles
    
    def _engineer_base_features(self, df: pd.DataFrame) -> pd.DataFrame:
        """
        Create base engineered features.
        """
        # =====================================================================
        # 1. BALANCE-BASED FEATURES
        # =====================================================================
        
        # Balance differences
        df['balance_diff_orig'] = df['newbalanceOrig'] - df['oldbalanceOrg']
        df['balance_diff_dest'] = df['newbalanceDest'] - df['oldbalanceDest']
        
        # Balance ratios (with safety for division by zero)
        df['balance_ratio_orig'] = np.where(
            df['oldbalanceOrg'] > 0,
            df['newbalanceOrig'] / df['oldbalanceOrg'],
            0
        )
        
        df['balance_ratio_dest'] = np.where(
            df['oldbalanceDest'] > 0,
            df['newbalanceDest'] / df['oldbalanceDest'],
            0
        )
        
        # Amount to balance ratio
        df['amount_to_old_balance_ratio'] = np.where(
            df['oldbalanceOrg'] > 0,
            df['amount'] / df['oldbalanceOrg'],
            df['amount'] / (df['amount'] + 1)  # fallback
        )
        
        # =====================================================================
        # 2. ANOMALY INDICATOR FEATURES
        # =====================================================================
        
        # Round amount detection (potential fraud indicator)
        df['is_round_amount'] = (
            (df['amount'] % 1000 == 0) | 
            (df['amount'] % 500 == 0)
        ).astype(int)
        
        # High amount flag
        df['is_high_amount'] = (df['amount'] > HIGH_VALUE_THRESHOLD).astype(int)
        
        # Zero balance indicators
        df['is_zero_balance_orig'] = (df['oldbalanceOrg'] == 0).astype(int)
        df['is_zero_balance_dest'] = (df['oldbalanceDest'] == 0).astype(int)
        
        # Amount matches entire balance (emptying account)
        df['amount_matches_balance'] = (
            np.abs(df['amount'] - df['oldbalanceOrg']) < 0.01
        ).astype(int)
        
        # Error in balance calculation (discrepancy indicator)
        expected_new_balance = df['oldbalanceOrg'] - df['amount']
        df['balance_error_orig'] = np.abs(df['newbalanceOrig'] - expected_new_balance)
        
        # =====================================================================
        # 3. TIME-BASED FEATURES (from step)
        # =====================================================================
        
        # Assuming step represents hours since start
        df['hour_of_day'] = df['step'] % 24
        df['day_of_week'] = (df['step'] // 24) % 7
        df['is_weekend'] = (df['day_of_week'] >= 5).astype(int)
        df['is_night_transaction'] = (
            (df['hour_of_day'] >= 22) | (df['hour_of_day'] <= 6)
        ).astype(int)
        
        # =====================================================================
        # 4. TRANSACTION TYPE RISK FEATURES
        # =====================================================================
        
        # Risk weights by transaction type (based on fraud prevalence)
        type_risk_map = {
            'CASH_OUT': 0.8,
            'TRANSFER': 0.7,
            'CASH_IN': 0.1,
            'DEBIT': 0.2,
            'PAYMENT': 0.1
        }
        
        if 'type' in df.columns:
            df['type_risk_weight'] = df['type'].map(type_risk_map).fillna(0.5)
        
        # =====================================================================
        # 5. INTERACTION FEATURES
        # =====================================================================
        
        # Log-transformed amount (reduces skewness)
        df['log_amount'] = np.log1p(df['amount'])
        
        # Velocity proxy: amount relative to typical transaction
        df['amount_velocity'] = df['amount'] / (df['amount'].rolling(10, min_periods=1).mean() + 1)
        
        # Balance utilization
        df['balance_utilization'] = np.where(
            df['oldbalanceOrg'] > 0,
            df['amount'] / df['oldbalanceOrg'],
            1.0
        ).clip(0, 10)
        
        return df
    
    def _add_user_relative_features(self, df: pd.DataFrame, user_series: pd.Series) -> pd.DataFrame:
        """
        Add features normalized relative to each user's historical behavior.
        
        These features help identify anomalous transactions for specific users.
        """
        # Initialize user-relative columns
        df['amount_zscore_user'] = 0.0
        df['amount_percentile_user'] = 0.5
        df['deviation_from_user_mean'] = 0.0
        
        for idx, user in enumerate(user_series):
            if user in self.user_profiles:
                profile = self.user_profiles[user]
                amount = df.loc[user_series.index[idx], 'amount']
                
                # Z-score relative to user's history
                if profile['amount_std'] > 0:
                    df.loc[user_series.index[idx], 'amount_zscore_user'] = (
                        (amount - profile['amount_mean']) / profile['amount_std']
                    )
                
                # Deviation from user mean
                df.loc[user_series.index[idx], 'deviation_from_user_mean'] = (
                    amount - profile['amount_mean']
                )
                
                # Percentile (simplified using mean/std assumption)
                df.loc[user_series.index[idx], 'amount_percentile_user'] = (
                    stats.norm.cdf(amount, profile['amount_mean'], profile['amount_std'] + 0.01)
                )
        
        # Clip extreme values
        df['amount_zscore_user'] = df['amount_zscore_user'].clip(-10, 10)
        
        return df
    
    def _enforce_schema(self, df: pd.DataFrame) -> pd.DataFrame:
        """
        Ensure output schema matches training schema.
        Handles missing columns and unseen categories.
        """
        if self.feature_stats is None:
            return df
        
        # Add missing columns with appropriate defaults
        for col in self.feature_stats.training_columns:
            if col not in df.columns:
                # Use training mean for numeric features
                if col in self.feature_stats.feature_means:
                    df[col] = self.feature_stats.feature_means[col]
                else:
                    df[col] = 0
        
        # Handle unseen categories in categorical columns
        if 'type' in df.columns:
            df['type'] = df['type'].apply(
                lambda x: x if x in VALID_TRANSACTION_TYPES else 'PAYMENT'
            )
        
        return df
    
    def add_velocity_features(self, df: pd.DataFrame, 
                               user_col: str = "nameOrig",
                               time_col: str = "step") -> pd.DataFrame:
        """
        Add velocity features using rolling windows.
        
        Calculates transaction counts and amounts over various time windows.
        This should be called during batch processing or with historical context.
        
        Args:
            df: DataFrame with transactions
            user_col: Column identifying the user
            time_col: Column representing time ordering
            
        Returns:
            DataFrame with velocity features added
        """
        df = df.sort_values(time_col)
        
        # Window sizes (in steps, assuming steps are hours)
        windows = {
            '1h': 1,
            '24h': 24,
            '7d': 168
        }
        
        # Initialize columns
        for window_name in windows.keys():
            df[f'txn_count_last_{window_name}'] = 0
            df[f'txn_amount_sum_{window_name}'] = 0.0
            df[f'txn_amount_avg_{window_name}'] = 0.0
        
        if user_col not in df.columns:
            return df
        
        # Group by user and compute rolling features
        for user, group in df.groupby(user_col):
            group = group.sort_values(time_col)
            indices = group.index
            
            for i, idx in enumerate(indices):
                current_time = group.loc[idx, time_col]
                
                for window_name, window_size in windows.items():
                    # Get transactions within window
                    mask = (
                        (group[time_col] >= current_time - window_size) &
                        (group[time_col] < current_time)
                    )
                    window_txns = group[mask]
                    
                    df.loc[idx, f'txn_count_last_{window_name}'] = len(window_txns)
                    df.loc[idx, f'txn_amount_sum_{window_name}'] = window_txns['amount'].sum()
                    df.loc[idx, f'txn_amount_avg_{window_name}'] = (
                        window_txns['amount'].mean() if len(window_txns) > 0 else 0
                    )
        
        return df
    
    def save(self, path: str = FEATURE_PIPELINE_PATH):
        """Save the fitted feature pipeline."""
        if not self.is_fitted:
            raise ValueError("Cannot save unfitted pipeline")
        
        joblib.dump({
            'feature_stats': self.feature_stats,
            'user_profiles': self.user_profiles,
            'is_fitted': self.is_fitted
        }, path)
        print(f"✅ Feature pipeline saved to {path}")
    
    @classmethod
    def load(cls, path: str = FEATURE_PIPELINE_PATH) -> 'FeatureEngineer':
        """Load a fitted feature pipeline."""
        data = joblib.load(path)
        
        engineer = cls()
        engineer.feature_stats = data['feature_stats']
        engineer.user_profiles = data['user_profiles']
        engineer.is_fitted = data['is_fitted']
        
        print(f"✅ Feature pipeline loaded from {path}")
        return engineer


def compute_velocity_features_realtime(
    transaction: Dict,
    recent_transactions: List[Dict],
    time_col: str = "step"
) -> Dict:
    """
    Compute velocity features for a single transaction in real-time.
    
    Args:
        transaction: Current transaction as dict
        recent_transactions: List of recent transactions for the same user
        time_col: Time column name
        
    Returns:
        Dictionary of velocity features
    """
    current_time = transaction.get(time_col, 0)
    
    windows = {'1h': 1, '24h': 24}
    features = {}
    
    for window_name, window_size in windows.items():
        # Filter transactions within window
        window_txns = [
            t for t in recent_transactions
            if current_time - window_size <= t.get(time_col, 0) < current_time
        ]
        
        features[f'txn_count_last_{window_name}'] = len(window_txns)
        
        amounts = [t.get('amount', 0) for t in window_txns]
        features[f'txn_amount_sum_{window_name}'] = sum(amounts)
        features[f'txn_amount_avg_{window_name}'] = (
            np.mean(amounts) if amounts else 0
        )
    
    return features


# =============================================================================
# CONVENIENCE FUNCTIONS
# =============================================================================

def prepare_features_for_training(
    train_df: pd.DataFrame,
    test_df: pd.DataFrame,
    save_pipeline: bool = True
) -> Tuple[pd.DataFrame, pd.DataFrame, FeatureEngineer]:
    """
    Prepare features for training with proper train/test separation.
    
    Args:
        train_df: Training DataFrame
        test_df: Test DataFrame
        save_pipeline: Whether to save the fitted pipeline
        
    Returns:
        Tuple of (transformed_train, transformed_test, fitted_engineer)
    """
    engineer = FeatureEngineer()
    
    # Fit on training data only
    train_transformed = engineer.fit_transform(train_df)
    
    # Transform test data using fitted statistics
    test_transformed = engineer.transform(test_df)
    
    if save_pipeline:
        engineer.save()
    
    return train_transformed, test_transformed, engineer


if __name__ == "__main__":
    # Test the feature engineering pipeline
    print("Testing Feature Engineering Pipeline...")
    
    # Create sample data
    sample_data = pd.DataFrame({
        'step': [1, 2, 3, 4, 5],
        'type': ['TRANSFER', 'CASH_OUT', 'PAYMENT', 'TRANSFER', 'CASH_OUT'],
        'amount': [1000, 5000, 200, 10000, 50000],
        'nameOrig': ['C1', 'C1', 'C2', 'C1', 'C2'],
        'oldbalanceOrg': [10000, 9000, 5000, 4000, 4800],
        'newbalanceOrig': [9000, 4000, 4800, 0, 0],
        'nameDest': ['M1', 'M2', 'M1', 'M3', 'M4'],
        'oldbalanceDest': [0, 0, 1000, 0, 0],
        'newbalanceDest': [1000, 5000, 1200, 10000, 50000]
    })
    
    # Test fit_transform
    engineer = FeatureEngineer()
    transformed = engineer.fit_transform(sample_data)
    
    print(f"\nOriginal columns: {sample_data.columns.tolist()}")
    print(f"Transformed columns: {transformed.columns.tolist()}")
    print(f"\nNew features added: {len(transformed.columns) - len(sample_data.columns)}")
    print("\nSample of engineered features:")
    print(transformed[['amount', 'balance_diff_orig', 'amount_to_old_balance_ratio', 
                       'is_round_amount', 'hour_of_day']].head())