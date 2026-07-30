// STEPS: 
// 1. Generate fake banking transactions
// 2. Send them to an ML model
// 3. Detect fraud
// 4. Save results in database
// 5. Send live updates to frontend using Socket.IO


import express from "express";
import { sendToML } from "../utils/mlClient.js";
import prisma from "../db.js";

const router = express.Router();

// -------------------------------------
// GLOBAL SIMULATION STATE
// -------------------------------------  

// to store interval reference (used to stop simulation)
let simulationInterval = null;

// to store live stats of simulation
let simulationStats = {
  generated: 0,           
  fraudDetected: 0,       
  isRunning: false,
  startedAt: null,
  totalAmount: 0,
  avgProbability: 0,
  _probSum: 0,            
  speed: "medium",
  fraud_rate: 0.2,
};


// -------------------------------------
// DATA USED FOR RANDOM GENERATION (FIXED)
// -------------------------------------

const TRANSACTION_TYPES = ["TRANSFER", "CASH_OUT", "PAYMENT", "DEBIT"];

const LOCATIONS = [
  "New York", "Los Angeles", "Chicago", "Delhi", "Kolkata",
  "London", "Paris", "Tokyo", "Dubai", "Singapore", "Mumbai", "Lagos"
];

const CHANNELS = ["web", "mobile_app", "atm", "branch"];


// -------------------------------------
//  GENERATE RANDOM TRANSACTION
// -------------------------------------  

function generateTransaction(forceFraud = null) {

  // Decide if this transaction is fraud or normal
  const isFraudulent =
    forceFraud !== null ? forceFraud : Math.random() < 0.2;

  // Fraud mostly uses TRANSFER or CASH_OUT
  let type;
  if (isFraudulent) {
    // For fraud transactions
    if (Math.random() > 0.5) {
        type = "TRANSFER";
    } else {
        type = "CASH_OUT";
    }

  } else {
    // For normal transactions
    const randomIndex = Math.floor(
        Math.random() * TRANSACTION_TYPES.length
    );
    type = TRANSACTION_TYPES[randomIndex];
  }
  
  // Common fields
  const customerId = Math.floor(Math.random() * 90000) + 10000;
  const location = LOCATIONS[Math.floor(Math.random() * LOCATIONS.length)];
  const step = Math.floor(Math.random() * 743) + 1;

  
  // -------------------------------------
  // FRAUD CASE
  // -------------------------------------  
  if (isFraudulent) {

    const oldBalance = Math.round(Math.random() * 450000 + 50000);  // [50,000, 500,000]

    // Fraud drains almost all money
    const amount =
      type === "TRANSFER"
        ? oldBalance
        : Math.round(oldBalance * 0.9);

    return {
      customer_id: customerId,
      amount,
      old_balance: oldBalance,
      new_balance: 0,
      location,
      type,
      step,

      // destination account
      oldbalanceDest: 0,
      newbalanceDest: amount,

      // fraud indicators
      is_new_device: Math.random() < 0.75 ? 1 : 0,
      country_risk: Math.min(1.0, Math.random() * 0.5 + 0.5),
      login_age_hours: Math.random() * 3,
      num_failed_logins: Math.floor(Math.random() * 5),
      is_first_recipient: Math.random() < 0.85 ? 1 : 0,
      channel: Math.random() < 0.5 ? "web" : "mobile_app",
    };

  }

  /* ---------------- NORMAL CASE ---------------- */

  else {

    const oldBalance = Math.round(Math.random() * 80000 + 2000);

    const amount = Math.round(
      Math.random() * Math.min(oldBalance * 0.25, 5000) + 50
    );

    const destOld = Math.round(Math.random() * 40000);

    return {
      customer_id: customerId,
      amount,
      old_balance: oldBalance,
      new_balance: oldBalance - amount,
      location,
      type,
      step,

      oldbalanceDest: destOld,
      newbalanceDest: destOld + amount,

      is_new_device: Math.random() < 0.08 ? 1 : 0,
      country_risk: Math.random() * 0.3,
      login_age_hours: Math.random() * 70 + 2,
      num_failed_logins: Math.random() < 0.1 ? 1 : 0,
      is_first_recipient: Math.random() < 0.30 ? 1 : 0,
      channel: CHANNELS[Math.floor(Math.random() * CHANNELS.length)],
    };
  }
}

// -------------------------------------
// MAIN SIMULATOR FUNCTION
// -------------------------------------

export const initSimulator = (io) => {

  let isProcessing = false;  // to prevent overlapping execution

  // start simulation

  router.post("/start", async (req, res) => {

    // If already running → do nothing
    if (simulationInterval) {
      return res.json({ status: "already_running", stats: simulationStats });
    }

    const { speed = "medium", fraud_rate = 0.2 } = req.body;

    // different speeds
    const intervals = {
      slow: 3000,
      medium: 1500,
      fast: 600,
    };

    const intervalMs = intervals[speed] || 1500;  // default: medium speed
    const fraudRateValue = parseFloat(fraud_rate);

    // reset stats
    simulationStats = {
      generated: 0,
      fraudDetected: 0,
      isRunning: true,
      startedAt: new Date().toISOString(),
      totalAmount: 0,
      avgProbability: 0,
      _probSum: 0,
      speed,
      fraud_rate: fraudRateValue,
    };

    /* ---------------- CORE LOOP ---------------- */

    simulationInterval = setInterval(async () => {

      if (isProcessing) return; // skip if still running
      isProcessing = true;

      try {

        // Step 1: Generate transaction
        const isFraud = Math.random() < fraudRateValue;
        const txData = generateTransaction(isFraud);

        // Step 2: Send to ML model
        const result = await sendToML(txData, false);

        if (result.error) {
          console.warn("ML error:", result.error);
          isProcessing = false;
          return;
        }

        // Step 3: Save in DB
        const saved = await prisma.transaction.create({
          data: {
            customer_id: txData.customer_id,
            amount: txData.amount,
            old_balance: txData.old_balance,
            new_balance: txData.new_balance,
            location: txData.location,
            tr_type: txData.type,
            fraud: result.fraud === 1,
            probability: result.probability || 0,
            risk_level: result.risk_level || "unknown",
            recommended_action: result.recommended_action || "review",
            model_version: result.model_version || "1.0.0",
          },
        });

        // update stats

        simulationStats.generated++;
        simulationStats.totalAmount += txData.amount;
        simulationStats._probSum += result.probability || 0;

        simulationStats.avgProbability =
          simulationStats._probSum / simulationStats.generated;

        if (result.fraud === 1) {
          simulationStats.fraudDetected++;
        }

        // real-time emit

        io.emit("new_transaction", { ...saved, simulated: true });

        io.emit("simulation_stats", {
          generated: simulationStats.generated,
          fraudDetected: simulationStats.fraudDetected,
          fraudRate:
            simulationStats.generated > 0
              ? simulationStats.fraudDetected / simulationStats.generated
              : 0,
          avgProbability: simulationStats.avgProbability,
          totalAmount: simulationStats.totalAmount,
          isRunning: true,
        });

      } catch (err) {
        console.error("Simulation error:", err.message);
      } finally {
        isProcessing = false;
      }

    }, intervalMs);

    io.emit("simulation_started", { speed, fraud_rate });

    res.json({ status: "started", intervalMs, stats: simulationStats });
  });

  // stop simulation

  router.post("/stop", (req, res) => {

    if (simulationInterval) {
      clearInterval(simulationInterval);
      simulationInterval = null;
    }

    simulationStats.isRunning = false;

    io.emit("simulation_stopped", simulationStats);

    res.json({ status: "stopped", stats: simulationStats });
  });

  // -------------------------------------
  // GET STATUS
  // -------------------------------------

  router.get("/status", (req, res) => {
    res.json(simulationStats);
  });

  // -------------------------------------
  // SINGLE TRANSACTION TEST
  // -------------------------------------

  router.post("/single", async (req, res) => {

    const { fraud = false } = req.body;

    const txData = generateTransaction(fraud);

    try {

      const result = await sendToML(txData, false);

      if (result.error) {
        return res.status(502).json({
          error: "ML service error",
          details: result.error,
        });
      }

      const saved = await prisma.transaction.create({
        data: {
          customer_id: txData.customer_id,
          amount: txData.amount,
          old_balance: txData.old_balance,
          new_balance: txData.new_balance,
          location: txData.location,
          tr_type: txData.type,
          fraud: result.fraud === 1,
          probability: result.probability || 0,
          risk_level: result.risk_level || "unknown",
          recommended_action: result.recommended_action || "review",
          model_version: result.model_version || "1.0.0",
        },
      });

      const responseData = {
        ...saved,
        ...txData,
        simulated: true,
      };

      io.emit("new_transaction", responseData);

      res.json({
        status: "success",
        transaction: responseData,
        prediction: result,
      });

    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
};