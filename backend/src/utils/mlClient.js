import axios from "axios";

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || "http://127.0.0.1:8000";

console.log("[ML Client] ML_SERVICE_URL:", ML_SERVICE_URL);

/**
 * Send transaction to ML service for fraud prediction
 * @param {Object} payload - Transaction data
 * @param {boolean} includeExplanation - Unused parameter retained for signature compatibility
 * @returns {Object} Prediction result with probability, risk level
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
      is_new_device: payload.is_new_device || 0,
      country_risk: payload.country_risk || 0,
      login_age_hours: payload.login_age_hours || 48.0,
      num_failed_logins: payload.num_failed_logins || 0,
      is_first_recipient: payload.is_first_recipient || 0,
      channel: payload.channel || "web",
      model: payload.model || "lightgbm",
      include_explanation: false,
      transaction_id: payload.transaction_id || null
    };

    console.log("[ML Client] Calling /predict with payload:", {
      type: mlPayload.type,
      amount: mlPayload.amount,
      step: mlPayload.step
    });
    
    const res = await axios.post(`${ML_SERVICE_URL}/predict`, mlPayload, { timeout: 5000 });
    
    console.log("[ML Client] ✓ Prediction successful:", {
      probability: res.data.fraud_probability_calibrated,
      risk_level: res.data.risk_level
    });
    
    return {
      fraud: res.data.is_fraud ? 1 : 0,
      probability: res.data.fraud_probability_calibrated,
      probability_raw: res.data.fraud_probability_raw,
      risk_level: res.data.risk_level,
      recommended_action: res.data.recommended_action,
      threshold: res.data.threshold_used,
      expected_cost_approve: null,
      expected_cost_decline: null,
      explanation: null,
      model_version: res.data.model_version,
      latency_ms: res.data.latency_ms
    };
  } catch (err) {
    console.error("[ML Client] ✗ Error calling ML service:", {
      message: err.message,
      code: err.code,
      status: err.response?.status,
      url: `${ML_SERVICE_URL}/predict`
    });
    return { 
      fraud: 0, 
      probability: 0,
      risk_level: "unknown",
      recommended_action: "approve",
      error: err.message 
    };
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