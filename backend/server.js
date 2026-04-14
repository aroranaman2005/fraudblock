import express from "express";
import http from "http";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";

import predictRoute, { setSocketIO } from "./src/routes/predict.js";
import transactionRoute from "./src/routes/transactions.js";
import authRoute from "./src/routes/auth.js";
import usersRoute from "./src/routes/users.js";
import logsRoute from "./src/routes/logs.js";
import rolesRoute from "./src/routes/roles.js";
import consentRoute from "./src/routes/consent.js";
import registrationRoute from "./src/routes/registration.js";

import { initSocket } from "./websocket.js";
import { initSimulator } from "./src/routes/simulate.js";
import { getMLHealth, getDriftStatus, getModelInfo, getFeedbackSummary, getNarrativeExplanation, getMLAnalytics, compareModels } from "./src/utils/mlClient.js";

// Middleware imports
import { authenticateJWT } from "./src/middleware/auth.js";
import { requestLogger, errorLogger, performanceMonitor } from "./src/middleware/logging.js";

// Load environment variables
dotenv.config();

// Global error handlers
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

const app = express();
const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || 'development';

// =========================================================================
// SECURITY MIDDLEWARE
// =========================================================================
// Helmet helps secure Express apps by setting various HTTP headers
app.use(helmet());

// CORS configuration
app.use(cors({
  origin: (process.env.CORS_ORIGIN || 'http://localhost:5173').split(','),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // limit each IP to 5 login attempts per windowMs
  message: 'Too many login attempts, please try again later.',
  skipSuccessfulRequests: true,
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use(limiter);

// Body parsing middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// =========================================================================
// LOGGING & MONITORING MIDDLEWARE
// =========================================================================
app.use(performanceMonitor);
app.use(requestLogger);

// =========================================================================
// PUBLIC ROUTES (No authentication required)
// =========================================================================
console.log('📝 Registering public routes...');

// Authentication routes (public, but with rate limiting)
app.use("/api/auth", authRoute);

// Consent routes (partially public for text retrieval and submission)
app.use("/api/consent", consentRoute);

// Registration routes (public for new user requests, admin endpoints are protected)
app.use("/api/registration", registrationRoute);

// Health check endpoints (no auth required)
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: "FraudBlock AI Backend",
    timestamp: new Date().toISOString(),
    environment: NODE_ENV
  });
});

// =========================================================================
// ML SERVICE ROUTES (Keep original functionality)
// =========================================================================
console.log('🤖 Registering ML service routes...');

// These endpoints proxy to the ML service
app.get("/api/ml/health", async (req, res) => {
  try {
    const health = await getMLHealth();
    res.json(health);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch ML health", details: err.message });
  }
});

app.get("/api/ml/drift", async (req, res) => {
  try {
    const drift = await getDriftStatus();
    res.json(drift);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch drift status", details: err.message });
  }
});

app.get("/api/ml/model-info", async (req, res) => {
  try {
    const info = await getModelInfo();
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch model info", details: err.message });
  }
});

app.get("/api/ml/feedback-summary", async (req, res) => {
  try {
    const summary = await getFeedbackSummary();
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch feedback summary", details: err.message });
  }
});

app.post("/api/ml/narrative", async (req, res) => {
  try {
    const result = await getNarrativeExplanation(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/ml/analytics", async (req, res) => {
  try {
    const result = await getMLAnalytics();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/ml/compare", async (req, res) => {
  try {
    const result = await compareModels(req.body);
    if (result.error) {
      return res.status(502).json({ error: "ML service unavailable", details: result.error });
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// PROTECTED ROUTES (Authentication required)
// =========================================================================
console.log('🔒 Registering protected routes...');

// Apply JWT authentication to all routes below
app.use("/api/transactions", authenticateJWT, transactionRoute);
app.use("/api/predict", authenticateJWT, predictRoute);

// User management routes (admin only)
app.use("/api/users", authenticateJWT, usersRoute);

// Audit logs routes (admin only)
app.use("/api/logs", authenticateJWT, logsRoute);

// Role management routes (admin only)
app.use("/api/roles", authenticateJWT, rolesRoute);

// =========================================================================
// WEBSOCKET & SIMULATOR SETUP
// =========================================================================
const server = http.createServer(app);
const io = initSocket(server);

// Pass socket.io to predict route
setSocketIO(io);

// Register simulator routes (needs io reference)
const simulatorRoute = initSimulator(io);
app.use("/api/simulate", authenticateJWT, simulatorRoute);

// =========================================================================
// ERROR HANDLING MIDDLEWARE
// =========================================================================
// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Endpoint not found',
    path: req.originalUrl,
    method: req.method
  });
});

// Global error handler
app.use(errorLogger);
app.use((err, req, res, next) => {
  console.error('❌ Error:', err);

  // Default error response
  const status = err.status || err.statusCode || 500;
  const message = err.message || 'Internal server error';

  res.status(status).json({
    success: false,
    message,
    ...(NODE_ENV === 'development' && { stack: err.stack })
  });
});

// =========================================================================
// SERVER STARTUP
// =========================================================================
server.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║         FraudBlock AI - Backend Server Started             ║
╠════════════════════════════════════════════════════════════╣
║ 🚀 Server:      http://localhost:${PORT}
║ 🌱 Environment: ${NODE_ENV}
║ 🔐 JWT Auth:    Enabled
║ 📊 Logging:     Database (MySQL)
║ 📝 RBAC:        Admin, Developer, Client
╚════════════════════════════════════════════════════════════╝

📚 API Documentation:
   • Auth:         POST   /api/auth/login
   • Users:        GET    /api/users (admin)
   • Logs:         GET    /api/logs (admin)
   • Roles:        GET    /api/roles (admin)
   • Transactions: GET    /api/transactions
   • ML Health:    GET    /api/ml/health

🔑 Default Credentials (from seeding):
   • Admin:     admin@fraudblock.io / Admin@1234
   • Developer: developer@fraudblock.io / Developer@1234
   • Client:    client@fraudblock.io / Client@1234
`);
});

export { app, server };