/**
 * FraudAlert component for displaying fraud alerts with review capability
 * Supports human-in-the-loop review workflow
 */
const FraudAlert = ({ tx, onReview, onDismiss, onInvestigate }) => {
  const getRiskColor = (level) => {
    switch (level?.toLowerCase()) {
      case "critical":
        return "border-red-600 bg-red-100";
      case "high":
        return "border-orange-500 bg-orange-100";
      case "medium":
        return "border-yellow-500 bg-yellow-100";
      case "low":
        return "border-blue-500 bg-blue-100";
      default:
        return "border-gray-500 bg-gray-100";
    }
  };

  const getRiskBadge = (level) => {
    const colors = {
      critical: "bg-red-600 text-white",
      high: "bg-orange-500 text-white",
      medium: "bg-yellow-500 text-white",
      low: "bg-blue-500 text-white",
      minimal: "bg-gray-400 text-white"
    };
    return colors[level?.toLowerCase()] || colors.minimal;
  };

  return (
    <div className={`border-l-4 p-4 rounded-lg mb-3 shadow-sm ${getRiskColor(tx.risk_level)}`}>
      <div className="flex justify-between items-start">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-lg">⚠️</span>
            <span className="font-bold text-gray-800">
              Fraud Alert - Transaction #{tx.id}
            </span>
            <span className={`px-2 py-0.5 rounded text-xs font-medium ${getRiskBadge(tx.risk_level)}`}>
              {tx.risk_level?.toUpperCase() || "UNKNOWN"}
            </span>
          </div>
          
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <div>
              <span className="text-gray-600">Customer:</span>{" "}
              <span className="font-medium">{tx.customer_id}</span>
            </div>
            <div>
              <span className="text-gray-600">Amount:</span>{" "}
              <span className="font-medium">${tx.amount?.toLocaleString()}</span>
            </div>
            <div>
              <span className="text-gray-600">Type:</span>{" "}
              <span className="font-medium">{tx.tr_type}</span>
            </div>
            <div>
              <span className="text-gray-600">Probability:</span>{" "}
              <span className="font-bold text-red-600">
                {((tx.probability || 0) * 100).toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Recommended Action */}
          {tx.recommended_action && (
            <div className="mt-2 text-sm">
              <span className="text-gray-600">Recommended:</span>{" "}
              <span className="font-medium text-orange-700">
                {tx.recommended_action.replace(/_/g, " ").toUpperCase()}
              </span>
            </div>
          )}

          {/* Quick Explanation */}
          {tx.explanation && (
            <div className="mt-2 text-xs text-gray-600">
              {(() => {
                try {
                  const exp = typeof tx.explanation === "string" 
                    ? JSON.parse(tx.explanation) 
                    : tx.explanation;
                  const topFactor = exp.risk_factors?.[0];
                  return topFactor 
                    ? `Top risk: ${topFactor.feature} - ${topFactor.reason}`
                    : null;
                } catch {
                  return null;
                }
              })()}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col gap-2 ml-4">
          {onReview && (
            <button
              onClick={() => onReview(tx)}
              className="px-3 py-1.5 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 transition"
            >
              Review
            </button>
          )}
          {onDismiss && (
            <button
              onClick={() => onDismiss(tx.id)}
              className="px-3 py-1.5 bg-gray-200 text-gray-700 text-sm font-medium rounded hover:bg-gray-300 transition"
            >
              Dismiss
            </button>
          )}
          {onInvestigate && (
            <button
              onClick={() => onInvestigate(tx)}
              className="px-3 py-1.5 bg-purple-600 text-white text-sm font-medium rounded hover:bg-purple-700 transition"
            >
              📋 Case File
            </button>
          )}
        </div>
      </div>

      {/* Timestamp */}
      <div className="mt-2 text-xs text-gray-500">
        {tx.timestamp ? new Date(tx.timestamp).toLocaleString() : "Just now"}
      </div>
    </div>
  );
};

export default FraudAlert;
