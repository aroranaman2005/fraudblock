import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";

/**
 * Navbar component for the Fraud Detection Dashboard
 */
const Navbar = ({ darkMode, setDarkMode }) => {
  const navigate = useNavigate();
  const { user, logout, isLoading: authLoading } = useAuth();
  const [time, setTime] = useState(new Date());
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [systemHealth, setSystemHealth] = useState({
    backend: "checking",
    mlService: "checking",
    websocket: "connected",
  });

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/login');
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Poll backend + ML health every 10 seconds
  useEffect(() => {
    const checkHealth = async () => {
      try {
        await api.get("/transactions/stats/summary");
        setSystemHealth((prev) => ({ ...prev, backend: "online" }));
      } catch {
        setSystemHealth((prev) => ({ ...prev, backend: "offline" }));
      }
      try {
        const res = await api.get("/ml/health");
        setSystemHealth((prev) => ({
          ...prev,
          mlService: res.data?.status === "healthy" ? "online" : "degraded",
        }));
      } catch {
        setSystemHealth((prev) => ({ ...prev, mlService: "offline" }));
      }
    };
    checkHealth();
    const interval = setInterval(checkHealth, 10000);
    return () => clearInterval(interval);
  }, []);

  const statusDot = (status) => {
    const colors = {
      online: "bg-green-400",
      offline: "bg-red-500",
      degraded: "bg-yellow-400",
      checking: "bg-gray-400",
      connected: "bg-green-400",
    };
    return colors[status] || "bg-gray-400";
  };

  const StatusPill = ({ label, status }) => (
    <div className="flex items-center gap-1.5 text-xs">
      <span className={`h-2 w-2 rounded-full ${statusDot(status)} ${status === "online" || status === "connected" ? "animate-pulse" : ""}`} />
      <span className="text-blue-100 font-medium">{label}</span>
      <span className={`font-semibold ${
        status === "online" || status === "connected" ? "text-green-300" :
        status === "offline" ? "text-red-300" :
        status === "degraded" ? "text-yellow-300" : "text-gray-300"
      }`}>
        {status === "checking" ? "…" : status.toUpperCase()}
      </span>
    </div>
  );

  return (
    <nav className={`shadow-lg transition-colors ${
      darkMode
        ? "bg-linear-to-r from-gray-800 to-gray-900"
        : "bg-linear-to-r from-blue-700 to-blue-900"
    } text-white`}>
      <div className="max-w-full mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Title */}
          <div className="flex items-center gap-3">
            <span className="text-2xl">🛡️</span>
            <div>
              <h1 className="text-lg font-bold tracking-tight leading-tight">
                FraudBlock AI
              </h1>
              <p className="text-xs text-blue-200">Enterprise Fraud Detection Platform</p>
            </div>
          </div>

          {/* System Health Pills */}
          <div className={`hidden md:flex items-center gap-4 px-4 py-2 rounded-lg ${
            darkMode ? "bg-gray-700/60" : "bg-blue-800/60"
          }`}>
            <StatusPill label="API" status={systemHealth.backend} />
            <span className="text-blue-600">|</span>
            <StatusPill label="ML" status={systemHealth.mlService} />
            <span className="text-blue-600">|</span>
            <StatusPill label="WS" status={systemHealth.websocket} />
          </div>

          {/* Right Controls */}
          <div className="flex items-center space-x-4">
            <div className="text-sm text-blue-200 font-mono">
              {time.toLocaleTimeString()}
            </div>
            <button
              onClick={() => setDarkMode(!darkMode)}
              className={`p-2 rounded-lg transition-colors ${
                darkMode
                  ? "bg-gray-700 hover:bg-gray-600"
                  : "bg-blue-700 hover:bg-blue-600"
              }`}
              title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            >
              {darkMode ? "☀️" : "🌙"}
            </button>

            {/* User Menu */}
            {user && (
              <div className="relative">
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg transition-colors ${
                    darkMode
                      ? "bg-gray-700 hover:bg-gray-600"
                      : "bg-blue-700 hover:bg-blue-600"
                  }`}
                >
                  <div className="flex flex-col items-end">
                    <span className="text-sm font-semibold">{user.firstName} {user.lastName}</span>
                    <span className="text-xs text-gray-300">{user.role?.name}</span>
                  </div>
                  <div className="w-8 h-8 bg-gradient-to-br from-blue-400 to-blue-600 rounded-full flex items-center justify-center text-white font-bold text-sm">
                    {user.firstName?.charAt(0)}{user.lastName?.charAt(0)}
                  </div>
                </button>

                {/* Dropdown Menu */}
                {showUserMenu && (
                  <div className={`absolute right-0 mt-2 w-48 rounded-lg shadow-xl z-50 ${
                    darkMode ? "bg-gray-800 border border-gray-700" : "bg-white border border-gray-200"
                  }`}>
                    <div className={`px-4 py-3 border-b ${darkMode ? "border-gray-700" : "border-gray-200"}`}>
                      <p className={`text-sm font-semibold ${darkMode ? "text-white" : "text-gray-900"}`}>
                        {user.email}
                      </p>
                      <p className={`text-xs mt-1 ${darkMode ? "text-gray-400" : "text-gray-500"}`}>
                        Role: {user.role?.name}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setShowUserMenu(false);
                        handleLogout();
                      }}
                      disabled={authLoading}
                      className={`w-full text-left px-4 py-2 text-sm font-medium transition-colors ${
                        darkMode
                          ? "hover:bg-gray-700 text-red-400 hover:text-red-300"
                          : "hover:bg-gray-100 text-red-600 hover:text-red-700"
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      {authLoading ? "Logging out..." : "Logout"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
