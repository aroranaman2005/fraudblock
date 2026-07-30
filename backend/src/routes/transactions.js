import express from "express";
import multer from "multer";
import XLSX from "xlsx";
import prisma from "../db.js";
import { sendToML } from "../utils/mlClient.js";
import { emitTransaction } from "../../websocket.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const normalizeKey = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

const firstValue = (row, aliases, fallback = "") => {
  const entries = Object.entries(row || {}).map(([key, value]) => [normalizeKey(key), value]);
  const lookup = new Map(entries);

  for (const alias of aliases) {
    const value = lookup.get(normalizeKey(alias));
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }

  return fallback;
};

const toNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const buildCustomerId = (row, rowNumber) => {
  const explicit = firstValue(row, ["customer_id", "customerid", "customer"]);
  if (explicit !== "") return Math.max(1, Math.trunc(toNumber(explicit, rowNumber)));

  const origin = String(firstValue(row, ["nameOrig", "origin", "account", "source_account"], `ROW_${rowNumber}`));
  const digits = origin.replace(/\D/g, "");
  if (digits) return Math.max(1, parseInt(digits.slice(-9), 10));

  let hash = 0;
  for (let index = 0; index < origin.length; index += 1) {
    hash = ((hash << 5) - hash + origin.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) || rowNumber;
};

const parseUploadedRows = (file) => {
  const name = (file.originalname || "").toLowerCase();
  const workbook = name.endsWith(".csv")
    ? XLSX.read(file.buffer.toString("utf8"), { type: "string" })
    : XLSX.read(file.buffer, { type: "buffer" });

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return [];
  }

  const sheet = workbook.Sheets[sheetName];
  return XLSX.utils.sheet_to_json(sheet, { defval: "" });
};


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

    // Get prediction (no explanation requested)
    const result = await sendToML(mlData, false);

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
        explanation: null,
        model_version: result.model_version || "1.0.0"
      },
    });

    // Emit with simplified data
    emitTransaction({
      ...saved,
      risk_level: result.risk_level,
      recommended_action: result.recommended_action,
      threshold: result.threshold,
      explanation: null
    });

    return res.json({
      status: "success",
      result: saved,
      prediction: {
        probability: result.probability,
        risk_level: result.risk_level,
        recommended_action: result.recommended_action,
        threshold: result.threshold,
        explanation: null
      }
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// --------------------------------------------------
// BULK IMPORT TRANSACTIONS FROM CSV/XLSX
// --------------------------------------------------
router.post("/import", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No file uploaded" });
    }

    const fileName = (req.file.originalname || "").toLowerCase();
    if (!fileName.endsWith(".csv") && !fileName.endsWith(".xlsx") && !fileName.endsWith(".xls")) {
      return res.status(400).json({ message: "Unsupported file type. Upload a CSV or Excel file." });
    }

    const rows = parseUploadedRows(req.file);
    const frauds = [];
    const errors = [];
    let processedCount = 0;

    for (const [index, row] of rows.entries()) {
      const rowNumber = index + 2;
      const amount = toNumber(firstValue(row, ["amount", "amt", "transaction_amount"]), NaN);
      const type = String(firstValue(row, ["type", "tr_type", "transaction_type"], "")).toUpperCase();

      if (!Number.isFinite(amount) || amount <= 0 || !type) {
        errors.push({ row_number: rowNumber, message: "Missing required fields: amount and type" });
        continue;
      }

      const oldBalance = toNumber(firstValue(row, ["old_balance", "oldbalanceOrg", "old_balance_org"], 0));
      const newBalance = toNumber(firstValue(row, ["new_balance", "newbalanceOrig", "new_balance_orig"], 0));
      const oldBalanceDest = toNumber(firstValue(row, ["oldbalanceDest", "old_balance_dest"], 0));
      const newBalanceDest = toNumber(firstValue(row, ["newbalanceDest", "new_balance_dest"], 0));
      const step = Math.max(1, Math.trunc(toNumber(firstValue(row, ["step", "txn_step", "transaction_step"], 1), 1)));

      const mlPayload = {
        customer_id: buildCustomerId(row, rowNumber),
        amount,
        old_balance: oldBalance,
        new_balance: newBalance,
        location: String(firstValue(row, ["location", "country", "region"], "CSV_IMPORT")),
        type,
        step,
        oldbalanceDest: oldBalanceDest,
        newbalanceDest: newBalanceDest,
      };

      const result = await sendToML(mlPayload, false);
      if (result.error) {
        errors.push({ row_number: rowNumber, message: result.error });
        continue;
      }

      const saved = await prisma.transaction.create({
        data: {
          customer_id: mlPayload.customer_id,
          amount: mlPayload.amount,
          old_balance: mlPayload.old_balance,
          new_balance: mlPayload.new_balance,
          location: mlPayload.location,
          tr_type: mlPayload.type,
          fraud: result.fraud === 1,
          probability: result.probability || 0,
          risk_level: result.risk_level || "unknown",
          recommended_action: result.recommended_action || "review",
          explanation: null,
          model_version: result.model_version || "1.0.0",
        },
      });

      emitTransaction({
        ...saved,
        risk_level: result.risk_level,
        recommended_action: result.recommended_action,
        threshold: result.threshold,
        explanation: null,
        imported: true,
      });

      processedCount += 1;

      if (result.fraud === 1) {
        frauds.push({
          row_number: rowNumber,
          transaction_id: saved.id,
          customer_id: saved.customer_id,
          amount: saved.amount,
          type: saved.tr_type,
          probability: result.probability || 0,
          threshold: result.threshold,
          risk_level: result.risk_level,
          recommended_action: result.recommended_action,
        });
      }
    }

    frauds.sort((left, right) => (right.probability || 0) - (left.probability || 0));

    return res.json({
      status: "success",
      filename: req.file.originalname,
      total_rows: rows.length,
      processed_rows: processedCount,
      fraud_count: frauds.length,
      frauds,
      errors,
    });
  } catch (error) {
    console.error("Bulk import error:", error);
    return res.status(500).json({ message: "Bulk import failed", error: error.message });
  }
});

// --------------------------------------------
// GET ALL TRANSACTIONS (GET /api/transactions/all)
// NOTE: Static routes MUST come before /:id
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
// GET TRANSACTION STATS (GET /api/transactions/stats/summary)
// Must be before /:id to avoid route conflict
// --------------------------------------------
router.get("/stats/summary", async (req, res) => {
  try {
    const total = await prisma.transaction.count();
    const fraudCount = await prisma.transaction.count({
      where: { fraud: true }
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
      reviewed_count: 0,
      review_rate: 0,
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
// Must be before /:id to avoid route conflict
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
      "recommended_action", "model_version", "timestamp"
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

// --------------------------------------------
// GET TRANSACTION BY ID (GET /api/transactions/:id)
// Dynamic route — must come AFTER all static routes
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

export default router;
