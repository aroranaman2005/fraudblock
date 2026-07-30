import axios from "axios";

export const api = axios.create({
  baseURL: "http://localhost:5000/api"
});

// Add request interceptor to include auth token
api.interceptors.request.use((config) => {
  const tokens = localStorage.getItem('tokens');
  if (tokens) {
    try {
      const { accessToken } = JSON.parse(tokens);
      if (accessToken) {
        config.headers.Authorization = `Bearer ${accessToken}`;
      }
    } catch (err) {
      console.error('Failed to parse tokens:', err);
    }
  }
  return config;
});

// Add response interceptor to handle token refresh
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;

      try {
        const tokens = localStorage.getItem('tokens');
        if (tokens) {
          const { refreshToken } = JSON.parse(tokens);
          const response = await axios.post('http://localhost:5000/api/auth/refresh', {
            refreshToken,
          });

          const { accessToken } = response.data.tokens;
          const newTokens = { accessToken, refreshToken };
          localStorage.setItem('tokens', JSON.stringify(newTokens));

          originalRequest.headers.Authorization = `Bearer ${accessToken}`;
          return api(originalRequest);
        }
      } catch (refreshError) {
        localStorage.removeItem('tokens');
        localStorage.removeItem('user');
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  }
);

// ===== ML Model APIs =====
export const getMLHealth = () =>
  api.get("/ml/health");

// Simulator
export const startSimulation = (config) =>
  api.post("/simulate/start", config);

export const stopSimulation = () =>
  api.post("/simulate/stop");

export const getSimulationStatus = () =>
  api.get("/simulate/status");

export const sendSingleTransaction = (fraud = false) =>
  api.post("/simulate/single", { fraud });

// Export CSV (returns blob)
export const exportCSV = () =>
  api.get("/transactions/export/csv", { responseType: "blob" });

export const importTransactionsFile = (file) => {
  const formData = new FormData();
  formData.append("file", file);

  return api.post("/transactions/import", formData);
};
