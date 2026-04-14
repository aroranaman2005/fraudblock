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

          const { accessToken } = response.data;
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

// ===== AUTH ENDPOINTS =====
export const authLogin = (email, password) =>
  api.post("/auth/login", { email, password });

export const authLogout = () =>
  api.post("/auth/logout");

export const authRefresh = (refreshToken) =>
  api.post("/auth/refresh", { refreshToken });

export const getAuthProfile = () =>
  api.get("/auth/profile");

// ===== TRANSACTION ENDPOINTS =====
export const getTransactions = (params = {}) => 
  api.get("/transactions", { params });

export const createTransaction = (data) => 
  api.post("/transactions", data);

export const submitFeedback = (transactionId, feedback) =>
  api.post(`/transactions/${transactionId}/feedback`, feedback);

export const getPendingReviews = () =>
  api.get("/transactions/review/pending");

export const getTransactionStats = () =>
  api.get("/transactions/stats/summary");

// ML Model APIs
export const getMLHealth = () =>
  api.get("/ml/health");

export const getDriftStatus = () =>
  api.get("/ml/drift");

export const getModelInfo = () =>
  api.get("/ml/model-info");

export const getFeedbackSummary = () =>
  api.get("/ml/feedback-summary");

// Narrative explanation
export const getNarrativeExplanation = (payload) =>
  api.post("/ml/narrative", payload);

// Analytics
export const getMLAnalytics = () =>
  api.get("/ml/analytics");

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

// A/B Model Comparison
export const compareModels = (txData) =>
  api.post("/ml/compare", txData);
