import { Server } from "socket.io";

let io = null;

const _parseAllowedOrigins = () => {
  const raw = process.env.CORS_ORIGIN || "http://localhost:5173";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
};

export const initSocket = (server) => {
  const allowedOrigins = _parseAllowedOrigins();

  io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    pingTimeout: 120000,      // Increased from 60000 — give more time before declaring dead
    pingInterval: 25000,
    upgradeTimeout: 30000,    // Prevents dropped upgrade handshakes
    transports: ["websocket", "polling"],
    allowUpgrades: true,
  });

  io.on("connection", (socket) => {
    console.log("Dashboard connected:", socket.id);
    
    // Send connection confirmation
    socket.emit("connected", { message: "Connected to fraud detection server" });
    
    socket.on("disconnect", (reason) => {
      console.log("Dashboard disconnected:", socket.id, "reason:", reason);
    });

    socket.on("error", (err) => {
      console.error("Socket error:", socket.id, err.message);
    });
  });

  return io;
};

// Helper to emit events from anywhere
export const emitTransaction = (transaction) => {
  if (io) {
    io.emit("new_transaction", transaction);
  }
};

export const emitReview = (data) => {
  if (io) {
    io.emit("transaction_reviewed", data);
  }
};

export { io };