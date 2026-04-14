import axios from "axios";

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || "http://localhost:8000";

/**
 * Send transaction to ML service for fraud prediction
 * @param {Object} payload - Transaction data
 * @param {boolean} includeExplanation - Whether to include SHAP explanation
 * @returns {Object} Prediction result with probability, risk level, and explanation
 */
export const sendToML = async (payload, includeExplanation = false) => {
  try {
    const mlPayload = {
      step: payload.step || 1,
      type: payload.type || payload.tr_type || "TRANSFER",
      amount: payload.amount,
      oldbalanceOrg: payload.old_balance || payload.oldbalanceOrg || 0,
      newbalanceOrig: payload.new_balance || payload.newbalanceOrig || 0,
      oldbalanceDest: payload.oldbalanceDest || 0,
      newbalanceDest: payload.newbalanceDest || 0,
      model: payload.model || "lightgbm",
      include_explanation: includeExplanation,
      transaction_id: payload.transaction_id || null
    };

    const res = await axios.post(`${ML_SERVICE_URL}/predict`, mlPayload);
    
    return {
      fraud: res.data.is_fraud ? 1 : 0,
      probability: res.data.fraud_probability_calibrated,
      probability_raw: res.data.fraud_probability_raw,
      risk_level: res.data.risk_level,
      recommended_action: res.data.recommended_action,
      threshold: res.data.threshold_used,
      expected_cost_approve: res.data.expected_cost_approve,
      expected_cost_decline: res.data.expected_cost_decline,
      explanation: res.data.explanation,
      model_version: res.data.model_version,
      latency_ms: res.data.latency_ms
    };
  } catch (err) {
    console.error("ML Service Error:", err.message);
    return { 
      fraud: 0, 
      probability: 0,
      risk_level: "unknown",
      recommended_action: "manual_review",
      error: err.message 
    };
  }
};

/**
 * Submit analyst feedback to ML service
 * @param {Object} feedback - Feedback data
 * @returns {Object} Feedback submission result
 */
export const submitFeedback = async (feedback) => {
  try {
    const res = await axios.post(`${ML_SERVICE_URL}/feedback`, {
      transaction_id: feedback.transaction_id,
      analyst_label: feedback.is_fraud ? 1 : 0,
      analyst_confidence: feedback.confidence || 0.9,
      analyst_id: feedback.analyst_id,
      feedback_reason: feedback.reason || ""
    });
    
    return {
      success: true,
      feedback_id: res.data.feedback_id,
      retraining_needed: res.data.retraining_recommendation?.should_retrain
    };
  } catch (err) {
    console.error("Feedback submission error:", err.message);
    return { success: false, error: err.message };
  }
};

/**
 * Get ML service health status
 * @returns {Object} Health status including model info and latency
 */
export const getMLHealth = async () => {
  try {
    const res = await axios.get(`${ML_SERVICE_URL}/health`);
    return res.data;
  } catch (err) {
    console.error("ML Health check error:", err.message);
    return { status: "error", error: err.message };
  }
};

/**
 * Get model information
 * @returns {Object} Model metadata including version and thresholds
 */
export const getModelInfo = async () => {
  try {
    const res = await axios.get(`${ML_SERVICE_URL}/model/info`);
    return res.data;
  } catch (err) {
    console.error("Model info error:", err.message);
    return { error: err.message };
  }
};

/**
 * Get feedback summary
 * @returns {Object} Summary of analyst feedback and retraining recommendations
 */
export const getFeedbackSummary = async () => {
  try {
    const res = await axios.get(`${ML_SERVICE_URL}/feedback/summary`);
    return res.data;
  } catch (err) {
    console.error("Feedback summary error:", err.message);
    return { error: err.message };
  }
};

/**
 * Get drift monitoring status
 * @returns {Object} Drift alerts and monitoring status
 */
export const getDriftStatus = async () => {
  try {
    const res = await axios.get(`${ML_SERVICE_URL}/monitoring/drift`);
    return res.data;
  } catch (err) {
    console.error("Drift status error:", err.message);
    return { error: err.message };
  }
};

/**
 * Generate narrative explanation for a transaction
 */
export const getNarrativeExplanation = async (payload) => {
  try {
    const res = await axios.post(`${ML_SERVICE_URL}/explain/narrative`, payload);
    return res.data;
  } catch (err) {
    console.error("Narrative explanation error:", err.message);
    return { error: err.message };
  }
};

/**
 * Get analytics summary from ML service logs
 */
export const getMLAnalytics = async () => {
  try {
    const res = await axios.get(`${ML_SERVICE_URL}/analytics/summary`);
    return res.data;
  } catch (err) {
    console.error("ML analytics error:", err.message);
    return { error: err.message };
  }
};

/**
 * Champion-Challenger A/B model comparison
 */
export const compareModels = async (payload) => {
  try {
    const res = await axios.post(`${ML_SERVICE_URL}/predict/compare`, payload);
    return res.data;
  } catch (err) {
    console.error("A/B compare error:", err.message);
    return { error: err.message };
  }
};