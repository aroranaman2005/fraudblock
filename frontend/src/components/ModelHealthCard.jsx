import { useState, useEffect } from "react";

/**
 * ModelHealthCard component for displaying ML model health status
 * Implements Phase 9 of the roadmap: Model monitoring dashboard
 */
const ModelHealthCard = ({ health }) => {
  const [expanded, setExpanded] = useState(false);

  if (!health) {
    return (
      <div className="bg-white rounded-xl shadow-md p-6">
        <div className="animate-pulse">
          <div className="h-4 bg-gray-200 rounded w-1/4 mb-4"></div>
          <div className="h-8 bg-gray-200 rounded w-1/2 mb-2"></div>
          <div className="h-4 bg-gray-200 rounded w-3/4"></div>
        </div>
      </div>
    );
  }

  const getStatusColor = (status) => {
    switch (status?.toLowerCase()) {
      case "healthy":
        return "text-green-500";
      case "warning":
        return "text-yellow-500";
      case "degraded":
        return "text-orange-500";
      case "critical":
        return "text-red-500";
      default:
        return "text-gray-500";
    }
  };

  const getStatusBg = (status) => {
    switch (status?.toLowerCase()) {
      case "healthy":
        return "bg-green-100";
      case "warning":
        return "bg-yellow-100";
      case "degraded":
        return "bg-orange-100";
      case "critical":
        return "bg-red-100";
      default:
        return "bg-gray-100";
    }
  };

  const getStatusIcon = (status) => {
    switch (status?.toLowerCase()) {
      case "healthy":
        return "✅";
      case "warning":
        return "⚠️";
      case "degraded":
        return "⚡";
      case "critical":
        return "🚨";
      default:
        return "❓";
    }
  };

  const formatUptime = (seconds) => {
    if (!seconds) return "N/A";
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${minutes}m`;
  };

  const formatLatency = (ms) => {
    if (ms === undefined || ms === null) return "N/A";
    return ms < 1000 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(2)}s`;
  };

  return (
    <div className="bg-white rounded-xl shadow-md overflow-hidden">
      {/* Header */}
      <div className={`p-4 ${getStatusBg(health.status)}`}>
        <div className="flex justify-between items-center">
          <div className="flex items-center">
            <span className="text-2xl mr-3">{getStatusIcon(health.status)}</span>
            <div>
              <h3 className="font-semibold text-gray-800">Model Health</h3>
              <p className={`text-sm font-medium ${getStatusColor(health.status)}`}>
                {health.status?.toUpperCase() || "UNKNOWN"}
              </p>
            </div>
          </div>
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-gray-500 hover:text-gray-700"
          >
            {expanded ? "▲" : "▼"}
          </button>
        </div>
      </div>

      {/* Quick Stats */}
      <div className="p-4 grid grid-cols-3 gap-4 border-b">
        <div className="text-center">
          <div className="text-2xl font-bold text-blue-600">
            {health.model_version || "N/A"}
          </div>
          <div className="text-xs text-gray-500">Model Version</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold text-purple-600">
            {health.predictions_today?.toLocaleString() || 0}
          </div>
          <div className="text-xs text-gray-500">Predictions Today</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold text-green-600">
            {formatUptime(health.uptime_seconds)}
          </div>
          <div className="text-xs text-gray-500">Uptime</div>
        </div>
      </div>

      {/* Expanded Details */}
      {expanded && (
        <div className="p-4 space-y-4">
          {/* Performance Metrics */}
          <div>
            <h4 className="font-medium text-gray-700 mb-2">Performance</h4>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="bg-gray-50 p-2 rounded">
                <div className="text-gray-500">Avg Latency</div>
                <div className="font-medium">{formatLatency(health.avg_latency_ms)}</div>
              </div>
              <div className="bg-gray-50 p-2 rounded">
                <div className="text-gray-500">P95 Latency</div>
                <div className="font-medium">{formatLatency(health.p95_latency_ms)}</div>
              </div>
              <div className="bg-gray-50 p-2 rounded">
                <div className="text-gray-500">Error Rate</div>
                <div className={`font-medium ${
                  health.error_rate > 0.05 ? "text-red-600" : "text-green-600"
                }`}>
                  {((health.error_rate || 0) * 100).toFixed(2)}%
                </div>
              </div>
              <div className="bg-gray-50 p-2 rounded">
                <div className="text-gray-500">Throughput</div>
                <div className="font-medium">{health.requests_per_second?.toFixed(1) || 0}/s</div>
              </div>
            </div>
          </div>

          {/* Drift Status */}
          {health.drift && (
            <div>
              <h4 className="font-medium text-gray-700 mb-2">Drift Monitoring</h4>
              <div className={`p-3 rounded-lg ${
                health.drift.is_drifting ? "bg-red-50 border border-red-200" : "bg-green-50 border border-green-200"
              }`}>
                <div className="flex justify-between items-center">
                  <span className={`font-medium ${
                    health.drift.is_drifting ? "text-red-700" : "text-green-700"
                  }`}>
                    {health.drift.is_drifting ? "⚠️ Drift Detected" : "✅ No Drift"}
                  </span>
                  <span className="text-sm text-gray-600">
                    PSI: {health.drift.max_psi?.toFixed(3) || "N/A"}
                  </span>
                </div>
                {health.drift.drifted_features?.length > 0 && (
                  <div className="mt-2 text-sm text-red-600">
                    Affected: {health.drift.drifted_features.join(", ")}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Model Info */}
          <div>
            <h4 className="font-medium text-gray-700 mb-2">Model Info</h4>
            <div className="text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-gray-500">Trained</span>
                <span>{health.trained_at ? new Date(health.trained_at).toLocaleDateString() : "N/A"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Calibration</span>
                <span>{health.calibration_method || "N/A"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Threshold</span>
                <span>{health.threshold?.toFixed(3) || "N/A"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">AUC Score</span>
                <span>{health.auc_score?.toFixed(3) || "N/A"}</span>
              </div>
            </div>
          </div>

          {/* Alerts */}
          {health.alerts?.length > 0 && (
            <div>
              <h4 className="font-medium text-gray-700 mb-2">Active Alerts</h4>
              <div className="space-y-2">
                {health.alerts.map((alert, idx) => (
                  <div 
                    key={idx} 
                    className={`p-2 rounded text-sm ${
                      alert.severity === "critical" ? "bg-red-100 text-red-700" :
                      alert.severity === "warning" ? "bg-yellow-100 text-yellow-700" :
                      "bg-gray-100 text-gray-700"
                    }`}
                  >
                    <span className="font-medium">{alert.type}:</span> {alert.message}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Last Updated */}
      <div className="px-4 py-2 bg-gray-50 text-xs text-gray-500 text-right">
        Last updated: {health.timestamp ? new Date(health.timestamp).toLocaleTimeString() : "N/A"}
      </div>
    </div>
  );
};

export default ModelHealthCard;
