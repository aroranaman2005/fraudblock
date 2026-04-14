import express from "express";
import prisma from "../db.js";
import { sendToML, submitFeedback } from "../utils/mlClient.js";
import { io } from "../../websocket.js";

const router = express.Router();


// CREATE NEW TRANSACTION (POST /api/transactions)
router.post("/", async (req, res) => {
  try {
    const data = req.body;

    // Support both naming conventions (old_balance OR oldbalanceOrg)
    const oldBalance = data.old_balance ?? data.oldbalanceOrg ?? 0;
    const newBalance = data.new_balance ?? data.newbalanceOrig ?? 0;

    const mlData = {
      customer_id: data.customer_id,
      amount: data.amount,
      old_balance: oldBalance,
      new_balance: newBalance,
      location: data.location || "UNKNOWN",
      type: data.type,
      step: data.step || 1,
      oldbalanceDest: data.oldbalanceDest || 0,
      newbalanceDest: data.newbalanceDest || 0
    };

    // Get prediction with explanation
    const result = await sendToML(mlData, true);

    const saved = await prisma.transaction.create({
      data: {
        customer_id: data.customer_id,
        amount: data.amount,
        old_balance: oldBalance,
        new_balance: newBalance,
        location: data.location || "UNKNOWN",
        tr_type: data.type,
        fraud: result.fraud === 1,
        probability: result.probability,
        risk_level: result.risk_level || "unknown",
        recommended_action: result.recommended_action || "review",
        explanation: result.explanation ? JSON.stringify(result.explanation) : null,
        model_version: result.model_version || "1.0.0"
      },
    });

    // Emit with enhanced data
    io.emit("new_transaction", {
      ...saved,
      risk_level: result.risk_level,
      recommended_action: result.recommended_action,
      explanation: result.explanation
    });

    return res.json({
      status: "success",
      result: saved,
      prediction: {
        probability: result.probability,
        risk_level: result.risk_level,
        recommended_action: result.recommended_action,
        explanation: result.explanation
      }
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// --------------------------------------------
// GET ALL TRANSACTIONS (GET /api/transactions/all)
// --------------------------------------------
router.get("/all", async (req, res) => {
  try {
    const transactions = await prisma.transaction.findMany({
      orderBy: { timestamp: "desc" },
    });

    return res.json(transactions);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// --------------------------------------------
// GET TRANSACTION BY ID (GET /api/transactions/:id)
// --------------------------------------------
router.get("/:id", async (req, res) => {
  try {
    const transaction = await prisma.transaction.findUnique({
      where: { id: parseInt(req.params.id) }
    });

    if (!transaction) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    return res.json(transaction);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// --------------------------------------------
// SUBMIT ANALYST FEEDBACK (POST /api/transactions/:id/feedback)
// --------------------------------------------
router.post("/:id/feedback", async (req, res) => {
  try {
    const transactionId = parseInt(req.params.id);
    const { is_fraud, confidence, analyst_id, reason } = req.body;

    // Get the original transaction
    const transaction = await prisma.transaction.findUnique({
      where: { id: transactionId }
    });

    if (!transaction) {
      return res.status(404).json({ message: "Transaction not found" });
    }

    // Submit feedback to ML service
    const feedbackResult = await submitFeedback({
      transaction_id: transactionId.toString(),
      is_fraud,
      confidence: confidence || 0.9,
      analyst_id: analyst_id || "unknown",
      reason: reason || ""
    });

    // Update transaction with analyst review
    const updated = await prisma.transaction.update({
      where: { id: transactionId },
      data: {
        analyst_reviewed: true,
        analyst_label: is_fraud,
        analyst_id: analyst_id,
        reviewed_at: new Date()
      }
    });

    // Emit update
    io.emit("transaction_reviewed", {
      id: transactionId,
      analyst_label: is_fraud,
      analyst_id: analyst_id
    });

    return res.json({
      status: "success",
      transaction: updated,
      feedback: feedbackResult
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// --------------------------------------------
// GET TRANSACTIONS FOR REVIEW (GET /api/transactions/review/pending)
// --------------------------------------------
router.get("/review/pending", async (req, res) => {
  try {
    const pendingReviews = await prisma.transaction.findMany({
      where: {
        AND: [
          { fraud: true },
          { analyst_reviewed: { not: true } }
        ]
      },
      orderBy: [
        { probability: "desc" },
        { amount: "desc" }
      ],
      take: 50
    });

    return res.json(pendingReviews);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// --------------------------------------------
// GET TRANSACTION STATS (GET /api/transactions/stats/summary)
// --------------------------------------------
router.get("/stats/summary", async (req, res) => {
  try {
    const total = await prisma.transaction.count();
    const fraudCount = await prisma.transaction.count({
      where: { fraud: true }
    });
    const reviewedCount = await prisma.transaction.count({
      where: { analyst_reviewed: true }
    });

    // Get risk level distribution
    const riskDistribution = await prisma.transaction.groupBy({
      by: ["risk_level"],
      _count: true
    });

    // Get average probability by risk level
    const avgProbByRisk = await prisma.transaction.groupBy({
      by: ["risk_level"],
      _avg: { probability: true }
    });

    return res.json({
      total,
      fraud_count: fraudCount,
      fraud_rate: total > 0 ? fraudCount / total : 0,
      reviewed_count: reviewedCount,
      review_rate: fraudCount > 0 ? reviewedCount / fraudCount : 0,
      risk_distribution: riskDistribution,
      avg_probability_by_risk: avgProbByRisk
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});


// --------------------------------------------
// EXPORT TRANSACTIONS AS CSV (GET /api/transactions/export/csv)
// --------------------------------------------
router.get("/export/csv", async (req, res) => {
  try {
    const transactions = await prisma.transaction.findMany({
      orderBy: { timestamp: "desc" },
      take: 10000,
    });

    const headers = [
      "id", "customer_id", "amount", "old_balance", "new_balance",
      "location", "tr_type", "fraud", "probability", "risk_level",
      "recommended_action", "model_version", "analyst_reviewed",
      "analyst_label", "analyst_id", "reviewed_at", "timestamp"
    ];

    const csvRows = [
      headers.join(","),
      ...transactions.map((t) =>
        headers.map((h) => {
          const val = t[h];
          if (val === null || val === undefined) return "";
          if (typeof val === "string" && val.includes(",")) return `"${val}"`;
          return val;
        }).join(",")
      ),
    ];

    res.setHeader("Content-Type", "text/csv");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="fraud_report_${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csvRows.join("\n"));
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Export failed" });
  }
});

export default router;

