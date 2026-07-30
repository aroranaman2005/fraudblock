import { io } from "socket.io-client";

// Persist socket across Vite HMR reloads to prevent connect/disconnect loops
let socket;
if (import.meta.hot && import.meta.hot.data.socket) {
  socket = import.meta.hot.data.socket;
} else {
  socket = io("http://localhost:5000", {
    // Prefer websocket-only in dev to avoid "transport close" during upgrade.
    transports: ["websocket"],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    reconnectionAttempts: Infinity,  // Keep trying — don't give up after 10 attempts
    timeout: 20000,
  });

  // Handle reconnection — request latest state after reconnect
  socket.on("reconnect", () => {
    console.log("🔄 Reconnected to server — requesting latest state");
    socket.emit("request_state");
  });
}

if (import.meta.hot) {
  import.meta.hot.data.socket = socket;
  import.meta.hot.accept();
}

export { socket };
