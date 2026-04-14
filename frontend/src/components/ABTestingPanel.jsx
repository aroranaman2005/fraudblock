import { useState, useEffect, useRef } from "react";
import { compareModels, sendSingleTransaction } from "../api";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, ScatterChart, Scatter, Cell
} from "recharts";

const ABTestingPanel = ({ darkMode, transactions }) => {
  const [abResults, setAbResults] = useState([]);
  const [runningAB, setRunningAB] = useState(false);
  const [abSummary, setAbSummary] = useState({
    total: 0,
    agreement: 0,
    lgb_fraud: 0,
    lr_fraud: 0,
    lgb_latency_sum: 0,
    lr_latency_sum: 0,
  });
  const abInterval = useRef(null);

  const dm = (l, d) => (darkMode ? d : l);
  const card = `p-6 shadow-md rounded-xl ${dm("bg-white", "bg-gray-800")}`;

  // Run a single A/B comparison from the most recent transaction
  const runSingleCompare = async (forceFraud = null) => {
    try {
      // Fire a transaction first, then compare
      const txRes = await sendSingleTransaction(forceFraud);
      const txData = txRes.data?.transaction || txRes.data?.result || txRes.data;

      const payload = {
        step: txData.step || Math.floor(Math.random() * 743) + 1,
        type: txData.tr_type || txData.type || "TRANSFER",
        amount: txData.amount,
        oldbalanceOrg: txData.old_balance || txData.oldbalanceOrg || 0,
        newbalanceOrig: txData.new_balance || txData.newbalanceOrig || 0,
        oldbalanceDest: txData.oldbalanceDest || 0,
        newbalanceDest: txData.newbalanceDest || 0,
      };

      const res = await compareModels(payload);
      if (res.data && !res.data.error) {
        addResult(res.data, payload);
      }
    } catch (e) {
      console.error("AB compare error:", e);
    }
  };

  const addResult = (data, payload) => {
    const entry = {
      id: Date.now(),
      amount: payload.amount,
      type: payload.type,
      lgb_prob: data.models.lightgbm?.probability_calibrated || 0,
      lr_prob: data.models.logistic?.probability_calibrated || 0,
      lgb_fraud: data.models.lightgbm?.is_fraud || false,
      lr_fraud: data.models.logistic?.is_fraud || false,
      lgb_risk: data.models.lightgbm?.risk_level || "unknown",
      lr_risk: data.models.logistic?.risk_level || "unknown",
      lgb_latency: data.models.lightgbm?.latency_ms || 0,
      lr_latency: data.models.logistic?.latency_ms || 0,
      agreement: data.agreement,
    };

    setAbResults((prev) => [entry, ...prev].slice(0, 200));
    setAbSummary((prev) => ({
      total: prev.total + 1,
      agreement: prev.agreement + (data.agreement ? 1 : 0),
      lgb_fraud: prev.lgb_fraud + (entry.lgb_fraud ? 1 : 0),
      lr_fraud: prev.lr_fraud + (entry.lr_fraud ? 1 : 0),
      lgb_latency_sum: prev.lgb_latency_sum + entry.lgb_latency,
      lr_latency_sum: prev.lr_latency_sum + entry.lr_latency,
    }));
  };

  // Auto-run A/B test
  const startAutoAB = () => {
    if (abInterval.current) return;
    setRunningAB(true);
    abInterval.current = setInterval(() => runSingleCompare(null), 2000);
  };

  const stopAutoAB = () => {
    if (abInterval.current) {
      clearInterval(abInterval.current);
      abInterval.current = null;
    }
    setRunningAB(false);
  };

  useEffect(() => () => stopAutoAB(), []);

  const resetAB = () => {
    stopAutoAB();
    setAbResults([]);
    setAbSummary({ total: 0, agreement: 0, lgb_fraud: 0, lr_fraud: 0, lgb_latency_sum: 0, lr_latency_sum: 0 });
  };

  const agreementRate = abSummary.total > 0
    ? ((abSummary.agreement / abSummary.total) * 100).toFixed(1)
    : "—";
  const lgbAvgLatency = abSummary.total > 0
    ? (abSummary.lgb_latency_sum / abSummary.total).toFixed(1)
    : "—";
  const lrAvgLatency = abSummary.total > 0
    ? (abSummary.lr_latency_sum / abSummary.total).toFixed(1)
    : "—";

  // Scatter data for probability comparison
  const scatterData = abResults.map((r) => ({
    lgb: (r.lgb_prob * 100).toFixed(1),
    lr: (r.lr_prob * 100).toFixed(1),
    agreement: r.agreement,
  }));

  // Bar chart comparison data
  const barData = [
    { metric: "Fraud Detected", LightGBM: abSummary.lgb_fraud, Logistic: abSummary.lr_fraud },
    { metric: "Legitimate", LightGBM: abSummary.total - abSummary.lgb_fraud, Logistic: abSummary.total - abSummary.lr_fraud },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Controls */}
      <div className={card}>
        <div className="flex items-center gap-3 mb-6">
          <span className="text-2xl">🔬</span>
          <h2 className={`text-xl font-bold ${dm("text-gray-800", "text-white")}`}>
            Champion-Challenger A/B Testing
          </h2>
          {runningAB && (
            <span className="px-3 py-1 bg-blue-500 text-white text-xs font-bold rounded-full animate-pulse">
              RUNNING
            </span>
          )}
        </div>
        <p className={`text-sm mb-6 ${dm("text-gray-500", "text-gray-400")}`}>
          Score every transaction with both LightGBM (champion) and Logistic Regression (challenger) simultaneously.
          Compare fraud detection rates, latency, and model agreement in real-time.
        </p>

        <div className="flex flex-wrap gap-3">
          <button
            onClick={runningAB ? stopAutoAB : startAutoAB}
            className={`px-5 py-2.5 rounded-lg font-bold text-white transition-all shadow ${
              runningAB ? "bg-red-600 hover:bg-red-700" : "bg-blue-600 hover:bg-blue-700"
            }`}
          >
            {runningAB ? "⏹ Stop A/B Test" : "▶ Auto A/B Test"}
          </button>
          <button
            onClick={() => runSingleCompare(false)}
            className="px-4 py-2.5 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-lg"
          >
            ✅ Compare Legit
          </button>
          <button
            onClick={() => runSingleCompare(true)}
            className="px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded-lg"
          >
            🚨 Compare Fraud
          </button>
          <button
            onClick={resetAB}
            className={`px-4 py-2.5 text-sm font-medium rounded-lg border transition-colors ${dm(
              "border-gray-300 text-gray-700 hover:bg-gray-50",
              "border-gray-600 text-gray-300 hover:bg-gray-700"
            )}`}
          >
            🗑 Reset
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: "Tests Run", value: abSummary.total, icon: "🧪", color: "text-blue-500" },
          { label: "Agreement Rate", value: `${agreementRate}%`, icon: "🤝", color: "text-green-500" },
          { label: "LightGBM Fraud", value: abSummary.lgb_fraud, icon: "🌲", color: "text-emerald-500" },
          { label: "Logistic Fraud", value: abSummary.lr_fraud, icon: "📐", color: "text-purple-500" },
          { label: "Disagreements", value: abSummary.total - abSummary.agreement, icon: "⚡", color: "text-orange-500" },
        ].map((k) => (
          <div key={k.label} className={card}>
            <div className="flex justify-between items-start">
              <div>
                <p className={`text-xs font-medium ${dm("text-gray-500", "text-gray-400")}`}>{k.label}</p>
                <p className={`text-2xl font-black mt-1 ${k.color}`}>{k.value}</p>
              </div>
              <span className="text-xl">{k.icon}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Scatter: LGB vs LR probability */}
        <div className={card}>
          <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
            Probability: LightGBM vs Logistic
          </h3>
          {scatterData.length > 0 ? (
            <ResponsiveContainer width="100%" height={280}>
              <ScatterChart>
                <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? "#374151" : "#e5e7eb"} />
                <XAxis type="number" dataKey="lgb" name="LightGBM %" domain={[0, 100]}
                  stroke={darkMode ? "#9ca3af" : "#6b7280"} />
                <YAxis type="number" dataKey="lr" name="Logistic %" domain={[0, 100]}
                  stroke={darkMode ? "#9ca3af" : "#6b7280"} />
                <Tooltip cursor={{ strokeDasharray: "3 3" }}
                  contentStyle={{ backgroundColor: darkMode ? "#1f2937" : "#fff",
                  border: "1px solid " + (darkMode ? "#374151" : "#e5e7eb") }} />
                <Scatter data={scatterData}>
                  {scatterData.map((entry, i) => (
                    <Cell key={i} fill={entry.agreement === true ? "#10b981" : "#ef4444"} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          ) : (
            <div className={`text-center py-12 ${dm("text-gray-400", "text-gray-500")}`}>
              Run comparisons to see the scatter plot
            </div>
          )}
          <div className="flex gap-4 mt-2 justify-center text-xs">
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-green-500 inline-block" /> Agree</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-red-500 inline-block" /> Disagree</span>
          </div>
        </div>

        {/* Bar: Fraud detection comparison */}
        <div className={card}>
          <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
            Detection Comparison
          </h3>
          {abSummary.total > 0 ? (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={barData}>
                <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? "#374151" : "#e5e7eb"} />
                <XAxis dataKey="metric" stroke={darkMode ? "#9ca3af" : "#6b7280"} />
                <YAxis stroke={darkMode ? "#9ca3af" : "#6b7280"} />
                <Tooltip contentStyle={{ backgroundColor: darkMode ? "#1f2937" : "#fff",
                  border: "1px solid " + (darkMode ? "#374151" : "#e5e7eb") }} />
                <Legend />
                <Bar dataKey="LightGBM" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Logistic" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className={`text-center py-12 ${dm("text-gray-400", "text-gray-500")}`}>
              Run comparisons to see detection results
            </div>
          )}
        </div>
      </div>

      {/* Latency Comparison + Model Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className={card}>
          <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
            Latency Comparison
          </h3>
          <div className="space-y-4">
            {[
              { name: "LightGBM (Champion)", avg: lgbAvgLatency, color: "bg-emerald-500" },
              { name: "Logistic (Challenger)", avg: lrAvgLatency, color: "bg-purple-500" },
            ].map((m) => (
              <div key={m.name}>
                <div className="flex justify-between mb-1">
                  <span className={`text-sm font-medium ${dm("text-gray-700", "text-gray-300")}`}>{m.name}</span>
                  <span className={`text-sm font-mono font-bold ${dm("text-gray-600", "text-gray-400")}`}>{m.avg} ms</span>
                </div>
                <div className={`w-full rounded-full h-3 ${dm("bg-gray-200", "bg-gray-700")}`}>
                  <div
                    className={`${m.color} h-3 rounded-full transition-all duration-500`}
                    style={{ width: `${Math.min(parseFloat(m.avg) || 0, 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className={card}>
          <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
            Model Agreement Analysis
          </h3>
          <div className="space-y-3">
            {[
              ["Tests Completed", abSummary.total],
              ["Models Agree", abSummary.agreement],
              ["Models Disagree", abSummary.total - abSummary.agreement],
              ["Agreement Rate", `${agreementRate}%`],
              ["LGB Fraud Rate", abSummary.total > 0 ? `${((abSummary.lgb_fraud / abSummary.total) * 100).toFixed(1)}%` : "—"],
              ["LR Fraud Rate", abSummary.total > 0 ? `${((abSummary.lr_fraud / abSummary.total) * 100).toFixed(1)}%` : "—"],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between">
                <span className={dm("text-gray-500", "text-gray-400")}>{label}</span>
                <span className={`font-semibold ${dm("text-gray-800", "text-white")}`}>{value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Results Table */}
      <div className={card}>
        <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
          Recent A/B Results
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className={dm("text-gray-500", "text-gray-400")}>
                <th className="text-left py-2 px-3 font-medium">Type</th>
                <th className="text-right py-2 px-3 font-medium">Amount</th>
                <th className="text-right py-2 px-3 font-medium">LightGBM</th>
                <th className="text-right py-2 px-3 font-medium">Logistic</th>
                <th className="text-center py-2 px-3 font-medium">Agree?</th>
                <th className="text-right py-2 px-3 font-medium">LGB Risk</th>
                <th className="text-right py-2 px-3 font-medium">LR Risk</th>
              </tr>
            </thead>
            <tbody>
              {abResults.slice(0, 20).map((r) => (
                <tr key={r.id} className={`border-t ${dm("border-gray-100", "border-gray-700")}`}>
                  <td className={`py-2 px-3 ${dm("text-gray-700", "text-gray-300")}`}>{r.type}</td>
                  <td className={`py-2 px-3 text-right font-mono ${dm("text-gray-700", "text-gray-300")}`}>
                    ${r.amount?.toLocaleString()}
                  </td>
                  <td className={`py-2 px-3 text-right font-mono font-bold ${r.lgb_fraud ? "text-red-500" : "text-green-500"}`}>
                    {(r.lgb_prob * 100).toFixed(1)}%
                  </td>
                  <td className={`py-2 px-3 text-right font-mono font-bold ${r.lr_fraud ? "text-red-500" : "text-green-500"}`}>
                    {(r.lr_prob * 100).toFixed(1)}%
                  </td>
                  <td className="py-2 px-3 text-center">
                    {r.agreement ? (
                      <span className="text-green-500 font-bold">✓</span>
                    ) : (
                      <span className="text-red-500 font-bold">✗</span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <span className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                      r.lgb_risk === "critical" ? "bg-red-600 text-white" :
                      r.lgb_risk === "high" ? "bg-orange-500 text-white" :
                      r.lgb_risk === "medium" ? "bg-yellow-400 text-gray-900" :
                      "bg-green-100 text-green-800"
                    }`}>
                      {r.lgb_risk}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">
                    <span className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                      r.lr_risk === "critical" ? "bg-red-600 text-white" :
                      r.lr_risk === "high" ? "bg-orange-500 text-white" :
                      r.lr_risk === "medium" ? "bg-yellow-400 text-gray-900" :
                      "bg-green-100 text-green-800"
                    }`}>
                      {r.lr_risk}
                    </span>
                  </td>
                </tr>
              ))}
              {abResults.length === 0 && (
                <tr>
                  <td colSpan={7} className={`py-8 text-center ${dm("text-gray-400", "text-gray-500")}`}>
                    No A/B results yet. Click a button above to start comparing.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ABTestingPanel;
