"""
Human-in-the-Loop Feedback Module
==================================
- Label noise and analyst corrections
- Feedback-driven retraining cycles
- Analyst feedback pipeline and retraining plan
"""

import json
import numpy as np
import pandas as pd
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from dataclasses import dataclass, asdict
from collections import defaultdict
import warnings
warnings.filterwarnings('ignore')

from src.config import (
    FEEDBACK_LOG_PATH, FEEDBACK_BATCH_SIZE, MIN_FEEDBACK_FOR_RETRAIN,
    RETRAIN_IF_PRECISION_DROP, RETRAIN_IF_RECALL_DROP, RETRAIN_INTERVAL_DAYS,
    LABEL_CONFIDENCE_THRESHOLD, LOGS_DIR
)


@dataclass
class FeedbackRecord:
    """Record of analyst feedback on a prediction."""
    feedback_id: str
    transaction_id: str
    timestamp: str
    original_prediction: float
    original_action: str
    analyst_label: int  # 0 = legitimate, 1 = fraud
    analyst_confidence: float  # 0-1 confidence in the label
    analyst_id: str
    feedback_reason: str
    correction_type: str  # 'confirmed', 'corrected_to_fraud', 'corrected_to_legit'


@dataclass
class RetrainingRecommendation:
    """Recommendation for model retraining."""
    should_retrain: bool
    urgency: str  # 'immediate', 'scheduled', 'optional'
    reasons: List[str]
    feedback_summary: Dict
    estimated_improvement: Optional[float]


class FeedbackCollector:
    """
    Collects and manages analyst feedback on model predictions.
    
    Supports:
    - Recording label corrections
    - Tracking analyst agreement
    - Aggregating feedback for retraining
    """
    
    def __init__(self, log_path: str = FEEDBACK_LOG_PATH):
        self.log_path = Path(log_path)
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        
        # In-memory feedback store
        self.feedback_records: List[FeedbackRecord] = []
        
        # Aggregated statistics
        self.total_feedback = 0
        self.corrections_count = 0
        self.false_positive_corrections = 0
        self.false_negative_corrections = 0
        
        # Load existing feedback
        self._load_existing_feedback()
    
    def _load_existing_feedback(self):
        """Load existing feedback from disk."""
        if self.log_path.exists():
            with open(self.log_path, 'r') as f:
                for line in f:
                    try:
                        data = json.loads(line)
                        record = FeedbackRecord(**data)
                        self.feedback_records.append(record)
                        self._update_stats(record)
                    except:
                        continue
            
            print(f"📂 Loaded {len(self.feedback_records)} existing feedback records")
    
    def record_feedback(
        self,
        transaction_id: str,
        original_prediction: float,
        original_action: str,
        analyst_label: int,
        analyst_confidence: float,
        analyst_id: str,
        feedback_reason: str = ""
    ) -> FeedbackRecord:
        """
        Record analyst feedback on a prediction.
        
        Args:
            transaction_id: ID of the transaction
            original_prediction: Model's fraud probability
            original_action: Action taken (approve/decline/review)
            analyst_label: True label from analyst (0 or 1)
            analyst_confidence: Analyst's confidence in their label
            analyst_id: ID of the reviewing analyst
            feedback_reason: Reason for the feedback/correction
            
        Returns:
            Created feedback record
        """
        # Determine correction type
        model_label = 1 if original_prediction >= 0.5 else 0
        
        if analyst_label == model_label:
            correction_type = 'confirmed'
        elif analyst_label == 1:
            correction_type = 'corrected_to_fraud'
        else:
            correction_type = 'corrected_to_legit'
        
        record = FeedbackRecord(
            feedback_id=f"fb_{datetime.now().strftime('%Y%m%d%H%M%S')}_{len(self.feedback_records)}",
            transaction_id=transaction_id,
            timestamp=datetime.now().isoformat(),
            original_prediction=original_prediction,
            original_action=original_action,
            analyst_label=analyst_label,
            analyst_confidence=analyst_confidence,
            analyst_id=analyst_id,
            feedback_reason=feedback_reason,
            correction_type=correction_type
        )
        
        # Store and log
        self.feedback_records.append(record)
        self._update_stats(record)
        self._persist_record(record)
        
        return record
    
    def _update_stats(self, record: FeedbackRecord):
        """Update aggregated statistics."""
        self.total_feedback += 1
        
        if record.correction_type != 'confirmed':
            self.corrections_count += 1
            
            if record.correction_type == 'corrected_to_legit':
                self.false_positive_corrections += 1
            else:
                self.false_negative_corrections += 1
    
    def _persist_record(self, record: FeedbackRecord):
        """Persist record to disk."""
        with open(self.log_path, 'a') as f:
            f.write(json.dumps(asdict(record)) + '\n')
    
    def get_feedback_summary(self) -> Dict:
        """Get summary of collected feedback."""
        if not self.feedback_records:
            return {'total': 0}
        
        recent_records = self.feedback_records[-100:]  # Last 100
        recent_corrections = sum(1 for r in recent_records if r.correction_type != 'confirmed')
        
        return {
            'total_feedback': self.total_feedback,
            'total_corrections': self.corrections_count,
            'false_positive_corrections': self.false_positive_corrections,
            'false_negative_corrections': self.false_negative_corrections,
            'correction_rate': self.corrections_count / self.total_feedback if self.total_feedback > 0 else 0,
            'recent_correction_rate': recent_corrections / len(recent_records) if recent_records else 0,
            'fp_rate': self.false_positive_corrections / self.total_feedback if self.total_feedback > 0 else 0,
            'fn_rate': self.false_negative_corrections / self.total_feedback if self.total_feedback > 0 else 0
        }
    
    def get_high_confidence_corrections(
        self,
        min_confidence: float = LABEL_CONFIDENCE_THRESHOLD
    ) -> List[FeedbackRecord]:
        """Get corrections with high analyst confidence."""
        return [
            r for r in self.feedback_records
            if r.correction_type != 'confirmed' and r.analyst_confidence >= min_confidence
        ]
    
    def export_for_retraining(self) -> pd.DataFrame:
        """
        Export feedback data formatted for model retraining.
        
        Returns:
            DataFrame with transaction_id and corrected labels
        """
        data = []
        for record in self.feedback_records:
            if record.analyst_confidence >= LABEL_CONFIDENCE_THRESHOLD:
                data.append({
                    'transaction_id': record.transaction_id,
                    'corrected_label': record.analyst_label,
                    'original_prediction': record.original_prediction,
                    'confidence': record.analyst_confidence,
                    'correction_type': record.correction_type
                })
        
        return pd.DataFrame(data)


class RetrainingManager:
    """
    Manages retraining decisions based on feedback and model performance.
    
    Decides when to retrain based on:
    - Volume of feedback corrections
    - Drift in model performance
    - Scheduled retraining intervals
    """
    
    def __init__(self, feedback_collector: FeedbackCollector):
        self.feedback_collector = feedback_collector
        self.last_retrain_date: Optional[datetime] = None
        self.performance_history: List[Dict] = []
    
    def should_retrain(
        self,
        current_metrics: Dict = None
    ) -> RetrainingRecommendation:
        """
        Determine if model should be retrained.
        
        Args:
            current_metrics: Current model performance metrics
            
        Returns:
            RetrainingRecommendation with decision and reasoning
        """
        reasons = []
        urgency = 'optional'
        
        feedback_summary = self.feedback_collector.get_feedback_summary()
        
        # Check feedback volume
        if feedback_summary['total_feedback'] >= MIN_FEEDBACK_FOR_RETRAIN:
            high_conf_corrections = self.feedback_collector.get_high_confidence_corrections()
            
            if len(high_conf_corrections) >= FEEDBACK_BATCH_SIZE:
                reasons.append(
                    f"Accumulated {len(high_conf_corrections)} high-confidence corrections"
                )
                urgency = 'scheduled'
        
        # Check correction rate
        if feedback_summary.get('recent_correction_rate', 0) > 0.2:
            reasons.append(
                f"High recent correction rate: {feedback_summary['recent_correction_rate']:.1%}"
            )
            urgency = 'immediate' if feedback_summary['recent_correction_rate'] > 0.3 else 'scheduled'
        
        # Check FN rate (missing fraud is critical)
        if feedback_summary.get('fn_rate', 0) > 0.1:
            reasons.append(
                f"High false negative rate: {feedback_summary['fn_rate']:.1%}"
            )
            urgency = 'immediate'
        
        # Check performance metrics if provided
        if current_metrics and self.performance_history:
            baseline = self.performance_history[0]
            
            precision_drop = baseline.get('precision', 0) - current_metrics.get('precision', 0)
            recall_drop = baseline.get('recall', 0) - current_metrics.get('recall', 0)
            
            if precision_drop >= RETRAIN_IF_PRECISION_DROP:
                reasons.append(f"Precision dropped by {precision_drop:.1%}")
                urgency = 'scheduled'
            
            if recall_drop >= RETRAIN_IF_RECALL_DROP:
                reasons.append(f"Recall dropped by {recall_drop:.1%}")
                urgency = 'immediate'
        
        # Check time since last retrain
        if self.last_retrain_date:
            days_since = (datetime.now() - self.last_retrain_date).days
            if days_since >= RETRAIN_INTERVAL_DAYS:
                reasons.append(f"{days_since} days since last retraining")
                urgency = 'scheduled' if urgency == 'optional' else urgency
        
        should_retrain = len(reasons) > 0
        
        # Estimate improvement potential
        estimated_improvement = None
        if should_retrain and feedback_summary['total_corrections'] > 0:
            # Rough estimate: improvement proportional to correction rate
            estimated_improvement = feedback_summary['correction_rate'] * 0.5
        
        return RetrainingRecommendation(
            should_retrain=should_retrain,
            urgency=urgency,
            reasons=reasons,
            feedback_summary=feedback_summary,
            estimated_improvement=estimated_improvement
        )
    
    def record_retrain(self, metrics: Dict):
        """Record that a retraining occurred."""
        self.last_retrain_date = datetime.now()
        self.performance_history.append({
            **metrics,
            'retrained_at': self.last_retrain_date.isoformat()
        })
    
    def get_retraining_data(self) -> Tuple[pd.DataFrame, List[str]]:
        """
        Get data to use for retraining.
        
        Returns:
            Tuple of (corrected labels DataFrame, list of transaction IDs to exclude from original data)
        """
        corrected_df = self.feedback_collector.export_for_retraining()
        
        # Get transaction IDs that have been corrected
        corrected_ids = corrected_df[
            corrected_df['correction_type'] != 'confirmed'
        ]['transaction_id'].tolist()
        
        return corrected_df, corrected_ids


class LabelNoiseHandler:
    """
    Handles potential label noise in training data.
    
    Techniques:
    - Confidence-weighted training
    - Label smoothing
    - Noise-robust loss functions
    """
    
    @staticmethod
    def apply_label_smoothing(
        y: np.ndarray,
        smoothing_factor: float = 0.1
    ) -> np.ndarray:
        """
        Apply label smoothing to reduce overconfidence.
        
        Args:
            y: Binary labels
            smoothing_factor: Amount of smoothing (0-0.5)
            
        Returns:
            Smoothed labels
        """
        y_smooth = y * (1 - smoothing_factor) + (1 - y) * smoothing_factor
        return y_smooth
    
    @staticmethod
    def compute_sample_weights(
        y: np.ndarray,
        confidence_scores: np.ndarray
    ) -> np.ndarray:
        """
        Compute sample weights based on label confidence.
        
        Higher confidence samples get higher weights.
        """
        # Normalize confidence scores
        weights = confidence_scores / confidence_scores.max()
        
        # Ensure minimum weight
        weights = np.clip(weights, 0.1, 1.0)
        
        return weights
    
    @staticmethod
    def detect_potential_mislabels(
        y_true: np.ndarray,
        y_prob: np.ndarray,
        threshold: float = 0.9
    ) -> np.ndarray:
        """
        Identify samples that might be mislabeled.
        
        A sample is potentially mislabeled if:
        - Labeled 0 but model is very confident it's fraud
        - Labeled 1 but model is very confident it's legitimate
        
        Args:
            y_true: True labels
            y_prob: Model predicted probabilities
            threshold: Confidence threshold
            
        Returns:
            Boolean mask of potential mislabels
        """
        potential_mislabels = (
            ((y_true == 0) & (y_prob >= threshold)) |
            ((y_true == 1) & (y_prob <= 1 - threshold))
        )
        
        return potential_mislabels


class AnalystWorkloadManager:
    """
    Manages analyst review workload and prioritization.
    """
    
    def __init__(self):
        self.analyst_assignments: Dict[str, List[str]] = defaultdict(list)
        self.review_queue: List[Dict] = []
    
    def add_to_review_queue(
        self,
        transaction_id: str,
        probability: float,
        amount: float,
        priority_score: float = None
    ):
        """
        Add a transaction to the review queue.
        
        Args:
            transaction_id: Transaction to review
            probability: Fraud probability
            amount: Transaction amount
            priority_score: Override priority score
        """
        if priority_score is None:
            # Default: prioritize by expected value of review
            # Higher probability + higher amount = higher priority
            priority_score = probability * np.log1p(amount)
        
        self.review_queue.append({
            'transaction_id': transaction_id,
            'probability': probability,
            'amount': amount,
            'priority_score': priority_score,
            'added_at': datetime.now().isoformat()
        })
        
        # Keep queue sorted by priority
        self.review_queue.sort(key=lambda x: -x['priority_score'])
    
    def assign_to_analyst(
        self,
        analyst_id: str,
        max_items: int = 10
    ) -> List[Dict]:
        """
        Assign top-priority items to an analyst.
        
        Args:
            analyst_id: Analyst to assign to
            max_items: Maximum items to assign
            
        Returns:
            List of assigned items
        """
        assigned = []
        remaining = []
        
        for item in self.review_queue:
            if len(assigned) < max_items:
                item['assigned_to'] = analyst_id
                item['assigned_at'] = datetime.now().isoformat()
                assigned.append(item)
                self.analyst_assignments[analyst_id].append(item['transaction_id'])
            else:
                remaining.append(item)
        
        self.review_queue = remaining
        return assigned
    
    def get_queue_stats(self) -> Dict:
        """Get statistics about the review queue."""
        if not self.review_queue:
            return {'queue_size': 0}
        
        return {
            'queue_size': len(self.review_queue),
            'avg_priority': np.mean([x['priority_score'] for x in self.review_queue]),
            'avg_probability': np.mean([x['probability'] for x in self.review_queue]),
            'total_amount_at_risk': sum(
                x['amount'] * x['probability'] for x in self.review_queue
            )
        }


# Global feedback collector instance
_feedback_collector: Optional[FeedbackCollector] = None
_retraining_manager: Optional[RetrainingManager] = None


def get_feedback_system() -> Tuple[FeedbackCollector, RetrainingManager]:
    """Get or create global feedback system."""
    global _feedback_collector, _retraining_manager
    
    if _feedback_collector is None:
        _feedback_collector = FeedbackCollector()
        _retraining_manager = RetrainingManager(_feedback_collector)
    
    return _feedback_collector, _retraining_manager


if __name__ == "__main__":
    print("Testing Human-in-the-Loop Feedback Module...")
    
    # Create collector
    collector = FeedbackCollector()
    
    # Simulate some feedback
    for i in range(10):
        prob = np.random.uniform(0.3, 0.9)
        true_label = 1 if np.random.random() < prob else 0
        
        collector.record_feedback(
            transaction_id=f"txn_{i}",
            original_prediction=prob,
            original_action='review',
            analyst_label=true_label,
            analyst_confidence=np.random.uniform(0.7, 1.0),
            analyst_id='analyst_1',
            feedback_reason='Test feedback'
        )
    
    # Check summary
    summary = collector.get_feedback_summary()
    print(f"\nFeedback Summary:")
    for key, value in summary.items():
        print(f"  {key}: {value}")
    
    # Check retraining recommendation
    manager = RetrainingManager(collector)
    recommendation = manager.should_retrain()
    
    print(f"\nRetraining Recommendation:")
    print(f"  Should retrain: {recommendation.should_retrain}")
    print(f"  Urgency: {recommendation.urgency}")
    print(f"  Reasons: {recommendation.reasons}")
