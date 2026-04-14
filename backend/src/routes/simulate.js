import express from "express";
import { sendToML } from "../utils/mlClient.js";
import prisma from "../db.js";

const router = express.Router();

let simulationInterval = null;
let simulationStats = {
  generated: 0,
  fraudDetected: 0,
  isRunning: false,
  startedAt: null,
  totalAmount: 0,
  avgProbability: 0,
  _probSum: 0,
};

const TRANSACTION_TYPES = ["TRANSFER", "CASH_OUT", "PAYMENT", "DEBIT"];
const LOCATIONS = [
  "New York", "Los Angeles", "Chicago", "Houston", "Phoenix",
  "London", "Paris", "Tokyo", "Dubai", "Singapore", "Mumbai", "Lagos"
];

function generateTransaction(forceFraud = null) {
  // 20% fraud rate by default, or honor forceFraud flag
  const isFraudulent = forceFraud !== null ? forceFraud : Math.random() < 0.2;
  const type = isFraudulent
    ? Math.random() > 0.5 ? "TRANSFER" : "CASH_OUT"
    : TRANSACTION_TYPES[Math.floor(Math.random() * TRANSACTION_TYPES.length)];

  const customerId = Math.floor(Math.random() * 90000) + 10000;
  const location = LOCATIONS[Math.floor(Math.random() * LOCATIONS.length)];
  const step = Math.floor(Math.random() * 743) + 1;

  if (isFraudulent) {
    const oldBalance = Math.round(Math.random() * 450000 + 50000);
    const amount = type === "TRANSFER"
      ? oldBalance                            // full drain
      : Math.round(oldBalance * 0.9);         // near-full drain for CASH_OUT
    return {
      customer_id: customerId,
      amount,
      old_balance: oldBalance,
      new_balance: 0,
      location,
      type,
      step,
      oldbalanceDest: 0,
      newbalanceDest: amount,
    };
  } else {
    const oldBalance = Math.round(Math.random() * 80000 + 2000);
    const amount = Math.round(Math.random() * Math.min(oldBalance * 0.25, 5000) + 50);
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
    };
  }
}

export const initSimulator = (io) => {
  // --------------------------------------------------
  // START SIMULATION
  // --------------------------------------------------
  router.post("/start", async (req, res) => {
    if (simulationInterval) {
      return res.json({ status: "already_running", stats: simulationStats });
    }

    const { speed = "medium", fraud_rate = 0.2 } = req.body;
    const intervals = { slow: 3000, medium: 1500, fast: 600 };
    const intervalMs = intervals[speed] || 1500;

    simulationStats = {
      generated: 0,
      fraudDetected: 0,
      isRunning: true,
      startedAt: new Date().toISOString(),
      totalAmount: 0,
      avgProbability: 0,
      _probSum: 0,
      speed,
    };

    simulationInterval = setInterval(async () => {
      const isFraud = Math.random() < parseFloat(fraud_rate);
      const txData = generateTransaction(isFraud);

      try {
        const result = await sendToML(txData, false);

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

        simulationStats.generated++;
        simulationStats.totalAmount += txData.amount;
        simulationStats._probSum += result.probability || 0;
        simulationStats.avgProbability =
          simulationStats._probSum / simulationStats.generated;
        if (result.fraud === 1) simulationStats.fraudDetected++;

        io.emit("new_transaction", { ...saved, simulated: true });
        io.emit("simulation_stats", {
          generated: simulationStats.generated,
          fraudDetected: simulationStats.fraudDetected,
          fraudRate: simulationStats.fraudDetected / simulationStats.generated,
          avgProbability: simulationStats.avgProbability,
          totalAmount: simulationStats.totalAmount,
          isRunning: true,
        });
      } catch (err) {
        console.error("[Simulator] Error:", err.message);
      }
    }, intervalMs);

    io.emit("simulation_started", { speed, fraud_rate });
    res.json({ status: "started", intervalMs, stats: simulationStats });
  });

  // --------------------------------------------------
  // STOP SIMULATION
  // --------------------------------------------------
  router.post("/stop", (req, res) => {
    if (simulationInterval) {
      clearInterval(simulationInterval);
      simulationInterval = null;
    }
    simulationStats.isRunning = false;
    io.emit("simulation_stopped", {
      generated: simulationStats.generated,
      fraudDetected: simulationStats.fraudDetected,
      isRunning: false,
    });
    res.json({ status: "stopped", stats: simulationStats });
  });

  // --------------------------------------------------
  // STATUS
  // --------------------------------------------------
  router.get("/status", (req, res) => {
    res.json({
      generated: simulationStats.generated,
      fraudDetected: simulationStats.fraudDetected,
      fraudRate: simulationStats.generated > 0
        ? simulationStats.fraudDetected / simulationStats.generated
        : 0,
      avgProbability: simulationStats.avgProbability,
      totalAmount: simulationStats.totalAmount,
      isRunning: simulationStats.isRunning,
    });
  });

  // --------------------------------------------------
  // SINGLE TEST TRANSACTION
  // --------------------------------------------------
  router.post("/single", async (req, res) => {
    const { fraud = false } = req.body;
    const txData = generateTransaction(fraud);
    try {
      const result = await sendToML(txData, true);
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
          explanation: result.explanation ? JSON.stringify(result.explanation) : null,
        },
      });
      io.emit("new_transaction", { ...saved, simulated: true });
      res.json({ status: "success", transaction: saved, prediction: result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
};
