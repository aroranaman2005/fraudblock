import { useState } from "react";

/**
 * TransactionReview component for analyst feedback (Human-in-the-Loop)
 * Implements Phase 9 of the roadmap: Transaction review and analyst override UI
 */
const TransactionReview = ({ transaction, onSubmit, onCancel, darkMode }) => {
  const [decision, setDecision] = useState(null);
  const [confidence, setConfidence] = useState(0.9);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);

  if (!transaction) return null;

  const dm = (light, dark) => (darkMode ? dark : light);

  const handleSubmit = async () => {
    if (decision === null) {
      alert("Please select a decision");
      return;
    }

    setLoading(true);
    try {
      await onSubmit(transaction.id, {
        is_fraud: decision,
        confidence,
        analyst_id: "analyst_1", // Would come from auth
        reason
      });
    } finally {
      setLoading(false);
    }
  };

  const getRiskBadge = (level) => {
    const colors = {
      critical: "bg-red-100 text-red-800 border-red-200",
      high: "bg-orange-100 text-orange-800 border-orange-200",
      medium: "bg-yellow-100 text-yellow-800 border-yellow-200",
      low: "bg-green-100 text-green-800 border-green-200",
      minimal: "bg-gray-100 text-gray-800 border-gray-200"
    };
    return colors[level] || colors.minimal;
  };

  // Parse explanation if it's a string
  const explanation = typeof transaction.explanation === "string"
    ? JSON.parse(transaction.explanation)
    : transaction.explanation;

  return (
    <div className={`rounded-xl shadow-md p-6 ${dm("bg-white", "bg-gray-800")}`}>
      {/* Header */}
      <div className="flex justify-between items-start mb-6">
        <div>
          <h3 className={`text-xl font-semibold ${dm("text-gray-900", "text-white")}`}>
            Transaction #{transaction.id}
          </h3>
          <p className={`text-sm ${dm("text-gray-500", "text-gray-400")}`}>
            {new Date(transaction.timestamp).toLocaleString()}
          </p>
        </div>
        <span className={`px-3 py-1 rounded-full text-sm font-medium border ${getRiskBadge(transaction.risk_level)}`}>
          {transaction.risk_level?.toUpperCase() || "UNKNOWN"} RISK
        </span>
      </div>

      {/* Transaction Details */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className={`rounded-lg p-4 ${dm("bg-gray-50", "bg-gray-700")}`}>
          <h4 className={`font-medium mb-3 ${dm("text-gray-700", "text-gray-200")}`}>Transaction Info</h4>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>Amount</span>
              <span className={`font-medium ${dm("text-gray-900", "text-white")}`}>${transaction.amount?.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>Type</span>
              <span className={`font-medium ${dm("text-gray-900", "text-white")}`}>{transaction.tr_type}</span>
            </div>
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>Location</span>
              <span className={`font-medium ${dm("text-gray-900", "text-white")}`}>{transaction.location}</span>
            </div>
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>Customer ID</span>
              <span className={`font-medium ${dm("text-gray-900", "text-white")}`}>{transaction.customer_id}</span>
            </div>
          </div>
        </div>

        <div className={`rounded-lg p-4 ${dm("bg-gray-50", "bg-gray-700")}`}>
          <h4 className={`font-medium mb-3 ${dm("text-gray-700", "text-gray-200")}`}>Balance Info</h4>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>Previous Balance</span>
              <span className={`font-medium ${dm("text-gray-900", "text-white")}`}>${transaction.old_balance?.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>New Balance</span>
              <span className={`font-medium ${dm("text-gray-900", "text-white")}`}>${transaction.new_balance?.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className={dm("text-gray-500", "text-gray-400")}>Balance Change</span>
              <span className={`font-medium ${
                transaction.old_balance - transaction.new_balance > 0 ? "text-red-600" : "text-green-600"
              }`}>
                ${Math.abs(transaction.old_balance - transaction.new_balance).toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ML Prediction */}
      <div className={`rounded-lg p-4 mb-6 ${dm("bg-blue-50", "bg-blue-900/30")}`}>
        <h4 className={`font-medium mb-3 ${dm("text-blue-800", "text-blue-300")}`}>ML Model Assessment</h4>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <div className="text-2xl font-bold text-blue-600">
              {(transaction.probability * 100).toFixed(1)}%
            </div>
            <div className={`text-sm ${dm("text-blue-700", "text-blue-400")}`}>Fraud Probability</div>
          </div>
          <div>
            <div className={`text-lg font-semibold ${dm("text-blue-600", "text-blue-300")}`}>
              {transaction.recommended_action?.replace(/_/g, " ").toUpperCase()}
            </div>
            <div className={`text-sm ${dm("text-blue-700", "text-blue-400")}`}>Recommended Action</div>
          </div>
          <div>
            <div className={`text-lg font-semibold ${dm("text-blue-600", "text-blue-300")}`}>
              {transaction.model_version || "1.0.0"}
            </div>
            <div className={`text-sm ${dm("text-blue-700", "text-blue-400")}`}>Model Version</div>
          </div>
        </div>
      </div>

      {/* Explanation */}
      {explanation && (
        <div className={`rounded-lg p-4 mb-6 ${dm("bg-yellow-50", "bg-yellow-900/20")}`}>
          <h4 className={`font-medium mb-3 ${dm("text-yellow-800", "text-yellow-300")}`}>Risk Factors</h4>
          {explanation.risk_factors?.length > 0 ? (
            <ul className="space-y-2">
              {explanation.risk_factors.map((factor, idx) => (
                <li key={idx} className="flex items-start text-sm">
                  <span className="text-red-500 mr-2">⚠</span>
                  <span>
                    <strong>{factor.feature}:</strong> {factor.reason}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={`text-sm ${dm("text-gray-600", "text-gray-400")}`}>No specific risk factors identified</p>
          )}
          
          {explanation.protective_factors?.length > 0 && (
            <>
              <h5 className={`font-medium mt-4 mb-2 ${dm("text-green-800", "text-green-300")}`}>Protective Factors</h5>
              <ul className="space-y-2">
                {explanation.protective_factors.map((factor, idx) => (
                  <li key={idx} className="flex items-start text-sm">
                    <span className="text-green-500 mr-2">✓</span>
                    <span>
                      <strong>{factor.feature}:</strong> {factor.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* Analyst Decision */}
      <div className={`border-t pt-6 ${dm("border-gray-200", "border-gray-600")}`}>
        <h4 className={`font-medium mb-4 ${dm("text-gray-700", "text-gray-200")}`}>Your Decision</h4>
        
        <div className="flex space-x-4 mb-4">
          <button
            onClick={() => setDecision(true)}
            className={`flex-1 py-3 px-4 rounded-lg border-2 transition ${
              decision === true
                ? dm("border-red-500 bg-red-50 text-red-700", "border-red-500 bg-red-900/30 text-red-400")
                : dm("border-gray-200 hover:border-red-300", "border-gray-600 hover:border-red-400 text-gray-300")
            }`}
          >
            <span className="text-lg">🚨</span>
            <span className="ml-2 font-medium">Confirm Fraud</span>
          </button>
          
          <button
            onClick={() => setDecision(false)}
            className={`flex-1 py-3 px-4 rounded-lg border-2 transition ${
              decision === false
                ? dm("border-green-500 bg-green-50 text-green-700", "border-green-500 bg-green-900/30 text-green-400")
                : dm("border-gray-200 hover:border-green-300", "border-gray-600 hover:border-green-400 text-gray-300")
            }`}
          >
            <span className="text-lg">✅</span>
            <span className="ml-2 font-medium">Mark Legitimate</span>
          </button>
        </div>

        {/* Confidence Slider */}
        <div className="mb-4">
          <label className={`block text-sm font-medium mb-2 ${dm("text-gray-700", "text-gray-200")}`}>
            Confidence Level: {(confidence * 100).toFixed(0)}%
          </label>
          <input
            type="range"
            min="0.5"
            max="1"
            step="0.05"
            value={confidence}
            onChange={(e) => setConfidence(parseFloat(e.target.value))}
            className={`w-full h-2 rounded-lg appearance-none cursor-pointer ${dm("bg-gray-200", "bg-gray-600")}`}
          />
          <div className={`flex justify-between text-xs mt-1 ${dm("text-gray-500", "text-gray-400")}`}>
            <span>50% (Uncertain)</span>
            <span>100% (Certain)</span>
          </div>
        </div>

        {/* Reason */}
        <div className="mb-6">
          <label className={`block text-sm font-medium mb-2 ${dm("text-gray-700", "text-gray-200")}`}>
            Reason (Optional)
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain your decision..."
            className={`w-full p-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${dm("bg-white border-gray-300 text-gray-900", "bg-gray-700 border-gray-600 text-white placeholder-gray-400")}`}
            rows={3}
          />
        </div>

        {/* Actions */}
        <div className="flex space-x-4">
          <button
            onClick={onCancel}
            className={`flex-1 py-2 px-4 border rounded-lg ${dm("border-gray-300 text-gray-700 hover:bg-gray-50", "border-gray-600 text-gray-300 hover:bg-gray-700")}`}
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={decision === null || loading}
            className={`flex-1 py-2 px-4 rounded-lg text-white font-medium ${
              decision === null || loading
                ? "bg-gray-400 cursor-not-allowed"
                : "bg-blue-600 hover:bg-blue-700"
            }`}
          >
            {loading ? "Submitting..." : "Submit Review"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TransactionReview;
