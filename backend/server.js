
import express from "express";
import http from "http";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";

import predictRoute, { setSocketIO } from "./src/routes/predict.js";
import transactionRoute from "./src/routes/transactions.js";
import authRoute from "./src/routes/auth.js";
import consentRoute from "./src/routes/consent.js";
import registrationRoute from "./src/routes/registration.js";

import { initSocket } from "./websocket.js";
import { initSimulator } from "./src/routes/simulate.js";
import { getMLHealth, getModelInfo } from "./src/utils/mlClient.js";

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


// SECURITY middleware
app.use(helmet());

// CORS configuration
app.use(cors({
  origin: (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174').split(','),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));



// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs(15 minutes)
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  skip: (req) => {
    const url = req.originalUrl || req.url || '';
    return url === '/health' || url === '/api/health' || url === '/api/ml/health' || url === '/api/ml/model-info';
  },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5000, // Increased limit to prevent lockout during testing
  message: 'Too many login attempts, please try again later.',
  skipSuccessfulRequests: true,
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use(limiter);

// Body parsing middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// LOGGING & MONITORING MIDDLEWARE
app.use(performanceMonitor);
app.use(requestLogger);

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


// ML SERVICE ROUTES (Keep original functionality)
app.get("/api/ml/health", async (req, res) => {
  try {
    const health = await getMLHealth();
    res.json(health);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch ML health", details: err.message });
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




// PROTECTED ROUTES (Authentication required)

// Apply JWT authentication to all routes below
app.use("/api/transactions", authenticateJWT, transactionRoute);
app.use("/api/predict", authenticateJWT, predictRoute);


// WEBSOCKET & SIMULATOR SETUP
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
║  Server:      http://localhost:${PORT}                     ║
║  Environment: ${NODE_ENV}                                  ║
╚════════════════════════════════════════════════════════════╝

APIs:
   • Auth:         POST   /api/auth/login
   • Transactions: GET    /api/transactions
   • ML Health:    GET    /api/ml/health
`);
});

export { app, server };