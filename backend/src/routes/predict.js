import express from "express";
import { sendToML } from "../utils/mlClient.js";

const router = express.Router();

// Store reference to io that will be set later
let socketIO = null;
export const setSocketIO = (io) => { 
  socketIO = io; 
  console.log("[Predict] Socket.IO reference set");
};

router.post("/", async (req, res) => {
  console.log("[Predict] === Request received ===");
  
  try {
    console.log("[Predict] Body:", JSON.stringify(req.body));
    
    const response = await sendToML(req.body);
    console.log("[Predict] ML response:", JSON.stringify(response));
    
    // Check for ML service errors
    if (response.error) {
      console.error("[Predict] ML service error:", response.error);
      return res.status(502).json({ error: "ML service error", details: response.error });
    }
    
    // Emit real-time update to dashboard
    if (socketIO) {
      const transaction = {
        id: Date.now().toString(),
        ...req.body,
        fraud_probability: response.probability_raw || response.probability || 0,
        fraud: response.fraud === 1,
        risk_level: response.risk_level || "unknown",
        recommended_action: response.recommended_action || "manual_review",
        threshold: response.threshold,
        timestamp: new Date().toISOString(),
        model_version: response.model_version || "1.0.0"
      };
      
      console.log("[Predict] Emitting transaction:", transaction.id);
      socketIO.emit("new_transaction", transaction);
      console.log(`[WebSocket] ✅ Emitted: Fraud=${transaction.fraud}, Prob=${((transaction.fraud_probability || 0) * 100).toFixed(1)}%`);
    } else {
      console.log("[Predict] No socketIO available");
    }
    
    console.log("[Predict] Sending response");
    return res.json(response);
  } catch (error) {
    console.error("[Predict Error]", error);
    return res.status(500).json({ error: error.message });
  }
});

export default router;
