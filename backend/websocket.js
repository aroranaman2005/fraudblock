import { Server } from "socket.io";

let io = null;

export const initSocket = (server) => {
  io = new Server(server, {
    cors: { origin: "*" },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ["websocket", "polling"],
    allowUpgrades: true,
  });

  io.on("connection", (socket) => {
    console.log("✅ Dashboard connected:", socket.id);
    
    // Send connection confirmation
    socket.emit("connected", { message: "Connected to fraud detection server" });
    
    socket.on("disconnect", (reason) => {
      console.log("❌ Dashboard disconnected:", socket.id, "reason:", reason);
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