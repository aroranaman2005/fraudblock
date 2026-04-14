import { io } from "socket.io-client";

// Persist socket across Vite HMR reloads to prevent connect/disconnect loops
let socket;
if (import.meta.hot && import.meta.hot.data.socket) {
  socket = import.meta.hot.data.socket;
} else {
  socket = io("http://localhost:5000", {
    transports: ["websocket", "polling"],
    reconnectionDelay: 2000,
    reconnectionDelayMax: 10000,
    reconnectionAttempts: 10,
    timeout: 60000,
  });
}

if (import.meta.hot) {
  import.meta.hot.data.socket = socket;
  import.meta.hot.accept();
}

export { socket };
