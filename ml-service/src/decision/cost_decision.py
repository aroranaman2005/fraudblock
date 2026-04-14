"""
Cost-Based Decision Layer for Fraud Detection
"""

import numpy as np
import joblib
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

from src.config import COST_THRESHOLDS_PATH, AMOUNT_BASED_THRESHOLDS, TIERED_REVIEW_CONFIG


@dataclass
class DecisionResult:
    """Result of making a decision on a transaction."""
    probability: float
    risk_level: str
    recommended_action: str
    expected_cost_approve: float
    expected_cost_decline: float
    cost_benefit: float
    threshold_used: float
    tier: Optional[str] = None
    review_type: Optional[str] = None
    review_time_minutes: Optional[float] = None


class CostBasedDecisionLayer:
    """Cost-aware decision making for fraud detection."""
    
    def __init__(
        self,
        cost_fp: float = 50.0,
        cost_fn: float = 500.0,
        cost_tp: float = -100.0,
        cost_tn: float = 0.0
    ):
        self.cost_fp = cost_fp
        self.cost_fn = cost_fn
        self.cost_tp = cost_tp
        self.cost_tn = cost_tn
        
        self.optimal_threshold: Optional[float] = 0.5
        # Updated thresholds for precision improvement
        self.multi_thresholds: Dict[str, float] = {
            'auto_approve': 0.05,
            'low_risk_review': 0.20,
            'medium_risk_review': 0.50,
            'high_risk_review': 0.80,
            'auto_decline': 0.90,
            'manual_review_min': 0.35,
            'manual_review_max': 0.85
        }
        
        # Amount-based thresholds for precision improvement
        self.amount_thresholds = AMOUNT_BASED_THRESHOLDS
        # Tiered review configuration
        self.tiered_config = TIERED_REVIEW_CONFIG

    def _total_cost(self, y_true: np.ndarray, y_pred: np.ndarray) -> float:
        """Compute aggregate confusion-matrix cost for a threshold."""
        tp = np.sum((y_true == 1) & (y_pred == 1))
        tn = np.sum((y_true == 0) & (y_pred == 0))
        fp = np.sum((y_true == 0) & (y_pred == 1))
        fn = np.sum((y_true == 1) & (y_pred == 0))
        return (
            fp * self.cost_fp +
            fn * self.cost_fn +
            tp * self.cost_tp +
            tn * self.cost_tn
        )

    def find_optimal_threshold(
        self,
        y_true: np.ndarray,
        y_prob: np.ndarray,
        amounts: Optional[np.ndarray] = None
    ) -> Tuple[float, Dict]:
        """Find threshold minimizing expected classification cost."""
        thresholds = np.linspace(0.01, 0.99, 99)
        best_threshold = 0.5
        best_cost = float("inf")
        best_metrics: Dict[str, float] = {}

        for threshold in thresholds:
            y_pred = (y_prob >= threshold).astype(int)
            total_cost = self._total_cost(y_true, y_pred)

            if total_cost < best_cost:
                tp = np.sum((y_true == 1) & (y_pred == 1))
                fp = np.sum((y_true == 0) & (y_pred == 1))
                fn = np.sum((y_true == 1) & (y_pred == 0))

                precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
                recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0

                best_cost = float(total_cost)
                best_threshold = float(threshold)
                best_metrics = {
                    'total_cost': best_cost,
                    'precision': float(precision),
                    'recall': float(recall),
                    'threshold': best_threshold
                }

        self.optimal_threshold = best_threshold
        return best_threshold, best_metrics

    def find_constrained_threshold(
        self,
        y_true: np.ndarray,
        y_prob: np.ndarray,
        min_recall: float = 0.85,
        min_precision: float = 0.30
    ) -> Tuple[float, Dict]:
        """Find lowest-cost threshold subject to precision/recall constraints."""
        thresholds = np.linspace(0.01, 0.99, 99)
        candidates = []

        for threshold in thresholds:
            y_pred = (y_prob >= threshold).astype(int)
            tp = np.sum((y_true == 1) & (y_pred == 1))
            fp = np.sum((y_true == 0) & (y_pred == 1))
            fn = np.sum((y_true == 1) & (y_pred == 0))

            precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
            recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0

            if recall >= min_recall and precision >= min_precision:
                candidates.append({
                    'threshold': float(threshold),
                    'cost': float(self._total_cost(y_true, y_pred)),
                    'precision': float(precision),
                    'recall': float(recall)
                })

        if not candidates:
            return self.optimal_threshold or 0.5, {
                'constraints_met': False,
                'threshold': self.optimal_threshold or 0.5
            }

        best = min(candidates, key=lambda x: x['cost'])
        return float(best['threshold']), {
            'constraints_met': True,
            'threshold': float(best['threshold']),
            'total_cost': float(best['cost']),
            'precision': float(best['precision']),
            'recall': float(best['recall'])
        }

    def find_precision_optimized_threshold(
        self,
        y_true: np.ndarray,
        y_prob: np.ndarray,
        target_recall: float = 0.90,
        min_precision: float = 0.0
    ) -> Tuple[float, Dict]:
        """
        Find threshold maximizing precision while meeting recall constraints.
        Ties are broken with lower total expected cost.
        """
        thresholds = np.linspace(0.01, 0.99, 99)
        candidates = []

        for threshold in thresholds:
            y_pred = (y_prob >= threshold).astype(int)
            tp = np.sum((y_true == 1) & (y_pred == 1))
            fp = np.sum((y_true == 0) & (y_pred == 1))
            fn = np.sum((y_true == 1) & (y_pred == 0))
            precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
            recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0

            if recall >= target_recall and precision >= min_precision:
                candidates.append({
                    "threshold": float(threshold),
                    "precision": float(precision),
                    "recall": float(recall),
                    "cost": float(self._total_cost(y_true, y_pred))
                })

        if not candidates:
            return self.optimal_threshold or 0.5, {
                "constraints_met": False,
                "threshold": self.optimal_threshold or 0.5
            }

        best = sorted(candidates, key=lambda x: (-x["precision"], x["cost"]))[0]
        self.optimal_threshold = float(best["threshold"])
        return self.optimal_threshold, {
            "constraints_met": True,
            "threshold": float(best["threshold"]),
            "precision": float(best["precision"]),
            "recall": float(best["recall"]),
            "total_cost": float(best["cost"])
        }

    def setup_multi_threshold_strategy(
        self,
        y_true: np.ndarray,
        y_prob: np.ndarray
    ) -> Dict[str, float]:
        """Set practical review bands around calibrated probability ranges."""
        fraud_probs = y_prob[y_true == 1]
        legit_probs = y_prob[y_true == 0]

        auto_approve = float(np.quantile(legit_probs, 0.50)) if len(legit_probs) else 0.10
        low_review = float(np.quantile(legit_probs, 0.85)) if len(legit_probs) else 0.30
        high_review = float(np.quantile(fraud_probs, 0.50)) if len(fraud_probs) else 0.60
        auto_decline = float(np.quantile(fraud_probs, 0.85)) if len(fraud_probs) else 0.85

        # Enforce monotonic ordering with conservative defaults as floor/ceiling.
        auto_approve = min(max(auto_approve, 0.05), 0.30)
        low_review = min(max(low_review, auto_approve + 0.05), 0.50)
        high_review = min(max(high_review, low_review + 0.10), 0.80)
        auto_decline = min(max(auto_decline, high_review + 0.05), 0.95)

        self.multi_thresholds = {
            'auto_approve': round(auto_approve, 3),
            'low_risk_review': round(low_review, 3),
            'medium_risk_review': round((low_review + high_review) / 2, 3),
            'high_risk_review': round(high_review, 3),
            'auto_decline': round(auto_decline, 3),
            # Borderline scores are explicitly sent for manual review.
            'manual_review_min': round((low_review + high_review) / 2, 3),
            'manual_review_max': round(auto_decline, 3)
        }
        return self.multi_thresholds
    
    def make_decision(
        self,
        probability: float,
        amount: float,
        use_amount_based_threshold: bool = True,
        use_tiered_review: bool = True
    ) -> DecisionResult:
        """Make a decision for a single transaction.
        
        Args:
            probability: Fraud probability from model [0, 1]
            amount: Transaction amount in dollars
            use_amount_based_threshold: If True, use amount-adaptive thresholds for higher precision
            use_tiered_review: If True, use tiered review system instead of binary approve/decline
        
        Returns:
            DecisionResult with decision, risk level, and estimated costs
        """
        # Calculate expected costs
        cost_fn_rate = 0.5
        cost_fp_rate = 0.01
        investigation_cost = 15.0
        
        expected_cost_approve = (
            probability * (self.cost_fn + amount * cost_fn_rate) +
            (1 - probability) * self.cost_tn
        )
        
        expected_cost_decline = (
            probability * self.cost_tp +
            (1 - probability) * (self.cost_fp + amount * cost_fp_rate) +
            investigation_cost
        )
        
        cost_benefit = expected_cost_approve - expected_cost_decline
        
        # Determine threshold to use
        if use_amount_based_threshold:
            threshold, review_type_config = self._get_amount_based_threshold(amount)
        else:
            threshold = self.optimal_threshold or 0.5
            review_type_config = "standard_review"
        
        # If using tiered review system
        if use_tiered_review:
            tier_decision = self._get_tiered_decision(probability)
            action = tier_decision['action']
            risk_level = "critical" if probability >= 0.85 else "high" if probability >= 0.65 else "medium" if probability >= 0.35 else "low" if probability >= 0.15 else "minimal"
            
            return DecisionResult(
                probability=probability,
                risk_level=risk_level,
                recommended_action=action,
                expected_cost_approve=expected_cost_approve,
                expected_cost_decline=expected_cost_decline,
                cost_benefit=cost_benefit,
                threshold_used=threshold,
                tier=tier_decision['tier'],
                review_type=tier_decision['review_type'],
                review_time_minutes=tier_decision['review_time_minutes']
            )
        else:
            # Traditional binary decision based on threshold
            risk_level = "high" if probability >= threshold else "low"
            action = "decline" if probability >= threshold else "approve"
            
            return DecisionResult(
                probability=probability,
                risk_level=risk_level,
                recommended_action=action,
                expected_cost_approve=expected_cost_approve,
                expected_cost_decline=expected_cost_decline,
                cost_benefit=cost_benefit,
                threshold_used=threshold
            )
    
    def _apply_multi_threshold(self, probability: float) -> Tuple[str, str]:
        """Apply multi-threshold strategy to determine action."""
        thresholds = self.multi_thresholds
        
        if probability >= thresholds.get('auto_decline', 0.85):
            return "critical", "auto_decline"
        elif probability >= thresholds.get('high_risk_review', 0.60):
            return "high", "detailed_review"
        elif probability >= thresholds.get('medium_risk_review', 0.30):
            return "medium", "standard_review"
        elif probability >= thresholds.get('low_risk_review', 0.10):
            return "low", "quick_review"
        else:
            return "minimal", "auto_approve"
    
    def _get_amount_based_threshold(self, amount: float) -> Tuple[float, str]:
        """Get fraud probability threshold based on transaction amount.
        
        Higher amounts warrant stricter thresholds (higher probability required to approve).
        """
        for bracket_name, bracket_config in self.amount_thresholds.items():
            if amount <= bracket_config['max_amount']:
                return bracket_config['threshold'], bracket_config['review_type']
        
        # Default to largest bracket
        return self.amount_thresholds['large']['threshold'], self.amount_thresholds['large']['review_type']
    
    def _get_tiered_decision(self, probability: float) -> Dict[str, any]:
        """Get tiered review decision based on fraud probability threshold.
        
        Returns decision tier information including review type, estimated time, and action.
        """
        manual_min = self.multi_thresholds.get("manual_review_min", 0.35)
        manual_max = self.multi_thresholds.get("manual_review_max", 0.85)
        if manual_min <= probability < manual_max:
            return {
                'tier': 'manual_review_zone',
                'action': 'manual_review',
                'review_type': 'analyst_review',
                'review_time_minutes': 20,
                'description': 'Borderline score; route to analyst instead of auto action'
            }

        for tier_name, tier_config in self.tiered_config.items():
            threshold_min = tier_config.get('threshold_min', 0.0)
            threshold_max = tier_config.get('threshold_max', 1.0)
            
            if threshold_min <= probability < threshold_max:
                return {
                    'tier': tier_name,
                    'action': tier_config['action'],
                    'review_type': tier_config.get('review_type', 'none'),
                    'review_time_minutes': tier_config.get('review_time_minutes', 0),
                    'description': tier_config.get('description', '')
                }
        
        # Default: auto-block for P >= 0.90
        return {
            'tier': 'tier_5_auto_block',
            'action': 'auto_block',
            'review_type': 'manual_appeal_only',
            'review_time_minutes': 0,
            'description': 'Automatic decline - manual appeal required'
        }
    
    def save(self, path: str = COST_THRESHOLDS_PATH):
        """Save threshold configuration."""
        joblib.dump({
            'optimal_threshold': self.optimal_threshold,
            'multi_thresholds': self.multi_thresholds,
            'cost_params': {
                'cost_fp': self.cost_fp,
                'cost_fn': self.cost_fn,
                'cost_tp': self.cost_tp,
                'cost_tn': self.cost_tn
            }
        }, path)
    
    @classmethod
    def load(cls, path: str) -> 'CostBasedDecisionLayer':
        """Load threshold configuration."""
        data = joblib.load(path)
        
        layer = cls(
            cost_fp=data['cost_params']['cost_fp'],
            cost_fn=data['cost_params']['cost_fn'],
            cost_tp=data['cost_params']['cost_tp'],
            cost_tn=data['cost_params']['cost_tn']
        )
        layer.optimal_threshold = data['optimal_threshold']
        layer.multi_thresholds = data['multi_thresholds']
        
        return layer
