import { useState } from "react";
import RiskGauge from "./RiskGauge";
import { getNarrativeExplanation } from "../api";

const CaseFile = ({ transaction, onClose, darkMode }) => {
  const [narrative, setNarrative] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const dm = (l, d) => (darkMode ? d : l);
  const tx = transaction;
  if (!tx) return null;

  const prob = tx.probability || 0;
  const riskLevel = tx.risk_level || "unknown";

  const loadNarrative = async () => {
    if (loaded) return;
    setLoading(true);
    try {
      const res = await getNarrativeExplanation({
        amount: tx.amount,
        type: tx.tr_type || tx.type,
        oldbalanceOrg: tx.old_balance || 0,
        newbalanceOrig: tx.new_balance || 0,
        oldbalanceDest: tx.oldbalanceDest || 0,
        newbalanceDest: tx.newbalanceDest || 0,
        fraud_probability: prob,
        risk_level: riskLevel,
        step: tx.step || 1,
      });
      setNarrative(res.data);
      setLoaded(true);
    } catch (e) {
      console.error("Narrative error:", e);
    } finally {
      setLoading(false);
    }
  };

  // Auto-load narrative on mount
  if (!loaded && !loading) loadNarrative();

  const riskColorMap = {
    critical: { bg: "bg-red-600", text: "text-white" },
    high: { bg: "bg-orange-500", text: "text-white" },
    medium: { bg: "bg-yellow-400", text: "text-gray-900" },
    low: { bg: "bg-green-500", text: "text-white" },
    minimal: { bg: "bg-green-300", text: "text-gray-900" },
  };
  const rc = riskColorMap[riskLevel] || { bg: "bg-gray-500", text: "text-white" };

  const balanceBefore = tx.old_balance || 0;
  const balanceAfter = tx.new_balance || 0;
  const drainPct = balanceBefore > 0 ? ((tx.amount / balanceBefore) * 100).toFixed(1) : "N/A";

  // Evidence items
  const evidence = [];
  if (prob >= 0.7) evidence.push({ severity: "critical", text: `Fraud probability extremely high (${(prob * 100).toFixed(1)}%)` });
  if (balanceBefore > 0 && tx.amount / balanceBefore > 0.9) evidence.push({ severity: "critical", text: `Account drained ${drainPct}%` });
  if ((tx.tr_type === "TRANSFER" || tx.tr_type === "CASH_OUT") && tx.amount > 50000) evidence.push({ severity: "high", text: `Large ${tx.tr_type} of $${tx.amount.toLocaleString()}` });
  if (tx.oldbalanceDest === 0 && tx.newbalanceDest === 0) evidence.push({ severity: "high", text: "Destination account shows no balance (possible mule)" });
  if (balanceAfter === 0 && balanceBefore > 0) evidence.push({ severity: "high", text: "Origin account fully depleted" });
  if (tx.amount % 1000 === 0 && tx.amount >= 10000) evidence.push({ severity: "medium", text: "Suspiciously round amount" });
  if (tx.step) {
    const hour = tx.step % 24;
    if (hour >= 22 || hour <= 5) evidence.push({ severity: "medium", text: `Off-hours transaction (hour ${hour})` });
  }
  if (prob < 0.3) evidence.push({ severity: "low", text: "Low fraud indicators — likely legitimate" });

  const sevIcon = { critical: "🔴", high: "🟠", medium: "🟡", low: "🟢" };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: "rgba(0,0,0,0.6)" }}>
      <div className={`w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl ${dm("bg-white", "bg-gray-900")} border ${dm("border-gray-200", "border-gray-700")}`}>
        {/* Header */}
        <div className={`sticky top-0 z-10 flex items-center justify-between px-6 py-4 border-b ${dm("bg-white border-gray-200", "bg-gray-900 border-gray-700")}`}>
          <div className="flex items-center gap-3">
            <span className="text-2xl">📋</span>
            <div>
              <h2 className={`text-lg font-bold ${dm("text-gray-800", "text-white")}`}>
                Forensic Case File
              </h2>
              <p className={`text-xs ${dm("text-gray-500", "text-gray-400")}`}>
                Transaction #{tx.id} — {new Date(tx.timestamp || Date.now()).toLocaleString()}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className={`px-3 py-1 text-sm font-bold rounded-full ${rc.bg} ${rc.text}`}>
              {riskLevel.toUpperCase()}
            </span>
            <button
              onClick={onClose}
              className={`p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition ${dm("text-gray-500", "text-gray-400")}`}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Top: Risk Gauge + Summary */}
          <div className="flex flex-col md:flex-row gap-6">
            <div className="flex justify-center">
              <RiskGauge probability={prob} size={160} darkMode={darkMode} />
            </div>
            <div className="flex-1 grid grid-cols-2 gap-3">
              {[
                { label: "Transaction ID", value: `#${tx.id}` },
                { label: "Customer ID", value: tx.customer_id },
                { label: "Type", value: tx.tr_type || tx.type },
                { label: "Amount", value: `$${tx.amount?.toLocaleString()}` },
                { label: "Balance Before", value: `$${balanceBefore.toLocaleString()}` },
                { label: "Balance After", value: `$${balanceAfter.toLocaleString()}` },
                { label: "Drain %", value: `${drainPct}%` },
                { label: "Model Version", value: tx.model_version || "—" },
              ].map((f) => (
                <div key={f.label} className={`p-3 rounded-lg ${dm("bg-gray-50", "bg-gray-800")}`}>
                  <p className={`text-xs font-medium ${dm("text-gray-400", "text-gray-500")}`}>{f.label}</p>
                  <p className={`text-sm font-bold mt-0.5 ${dm("text-gray-800", "text-white")}`}>{f.value}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Evidence */}
          <div>
            <h3 className={`text-sm font-bold uppercase tracking-wide mb-3 ${dm("text-gray-700", "text-gray-300")}`}>
              Evidence ({evidence.length} indicators)
            </h3>
            <div className="space-y-2">
              {evidence.map((e, i) => (
                <div
                  key={i}
                  className={`flex items-start gap-2 p-3 rounded-lg border ${
                    e.severity === "critical" ? dm("bg-red-50 border-red-200", "bg-red-900/20 border-red-800") :
                    e.severity === "high" ? dm("bg-orange-50 border-orange-200", "bg-orange-900/20 border-orange-800") :
                    e.severity === "medium" ? dm("bg-yellow-50 border-yellow-200", "bg-yellow-900/20 border-yellow-800") :
                    dm("bg-green-50 border-green-200", "bg-green-900/20 border-green-800")
                  }`}
                >
                  <span className="shrink-0 mt-0.5">{sevIcon[e.severity]}</span>
                  <div>
                    <span className={`text-xs font-bold uppercase tracking-wide ${
                      e.severity === "critical" ? "text-red-600" :
                      e.severity === "high" ? "text-orange-600" :
                      e.severity === "medium" ? "text-yellow-600" :
                      "text-green-600"
                    }`}>
                      {e.severity}
                    </span>
                    <p className={`text-sm ${dm("text-gray-700", "text-gray-300")}`}>{e.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* AI Narrative */}
          <div>
            <h3 className={`text-sm font-bold uppercase tracking-wide mb-3 ${dm("text-gray-700", "text-gray-300")}`}>
              AI Analysis
            </h3>
            <div className={`p-4 rounded-lg border ${dm("bg-blue-50 border-blue-200", "bg-blue-900/20 border-blue-800")}`}>
              {loading ? (
                <div className="animate-pulse space-y-2">
                  <div className={`h-3 rounded w-full ${dm("bg-blue-100", "bg-blue-800")}`} />
                  <div className={`h-3 rounded w-5/6 ${dm("bg-blue-100", "bg-blue-800")}`} />
                  <div className={`h-3 rounded w-4/5 ${dm("bg-blue-100", "bg-blue-800")}`} />
                </div>
              ) : narrative ? (
                <div>
                  <p className={`text-sm leading-relaxed ${dm("text-gray-700", "text-gray-300")}`}>
                    {narrative.narrative}
                  </p>
                  {narrative.key_factors?.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {narrative.key_factors.map(([name, weight, severity], i) => (
                        <span
                          key={i}
                          className={`px-2 py-1 text-xs font-medium rounded-full ${
                            severity === "high" ? dm("bg-red-100 text-red-700", "bg-red-900/40 text-red-300") :
                            severity === "medium" ? dm("bg-yellow-100 text-yellow-700", "bg-yellow-900/40 text-yellow-300") :
                            dm("bg-gray-100 text-gray-600", "bg-gray-700 text-gray-400")
                          }`}
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className={`text-sm ${dm("text-gray-500", "text-gray-400")}`}>
                  Unable to load AI analysis.
                </p>
              )}
            </div>
          </div>

          {/* Timeline */}
          <div>
            <h3 className={`text-sm font-bold uppercase tracking-wide mb-3 ${dm("text-gray-700", "text-gray-300")}`}>
              Transaction Timeline
            </h3>
            <div className="space-y-0">
              {[
                { time: tx.timestamp || new Date().toISOString(), event: "Transaction initiated", detail: `${tx.tr_type || tx.type} of $${tx.amount?.toLocaleString()} from Customer ${tx.customer_id}`, icon: "📤" },
                { time: tx.timestamp || new Date().toISOString(), event: "ML Scoring", detail: `Probability: ${(prob * 100).toFixed(1)}% | Risk: ${riskLevel} | Action: ${tx.recommended_action || "review"}`, icon: "🤖" },
                ...(tx.fraud ? [{ time: tx.timestamp, event: "Fraud Alert Triggered", detail: `Transaction flagged for ${tx.recommended_action || "manual review"}`, icon: "🚨" }] : []),
                ...(tx.analyst_reviewed ? [{ time: tx.reviewed_at || tx.timestamp, event: "Analyst Review", detail: `Analyst ${tx.analyst_id || "—"} marked as ${tx.analyst_label === 1 ? "FRAUD" : "LEGITIMATE"}`, icon: "👨‍💼" }] : []),
              ].map((step, i, arr) => (
                <div key={i} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span className="text-lg">{step.icon}</span>
                    {i < arr.length - 1 && <div className={`w-0.5 flex-1 my-1 ${dm("bg-gray-200", "bg-gray-700")}`} />}
                  </div>
                  <div className="pb-4">
                    <p className={`text-sm font-semibold ${dm("text-gray-800", "text-white")}`}>{step.event}</p>
                    <p className={`text-xs ${dm("text-gray-500", "text-gray-400")}`}>{step.detail}</p>
                    <p className={`text-xs mt-0.5 ${dm("text-gray-400", "text-gray-500")}`}>
                      {new Date(step.time).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Recommended Actions */}
          <div>
            <h3 className={`text-sm font-bold uppercase tracking-wide mb-3 ${dm("text-gray-700", "text-gray-300")}`}>
              Recommended Actions
            </h3>
            <div className={`p-4 rounded-lg ${dm("bg-gray-50", "bg-gray-800")}`}>
              <ul className="space-y-2">
                {prob >= 0.7 ? (
                  <>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>🔒</span> Immediately block further transactions from Customer {tx.customer_id}
                    </li>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>📞</span> Initiate customer verification callback
                    </li>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>📑</span> File Suspicious Activity Report (SAR)
                    </li>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>🔍</span> Cross-reference with known fraud ring patterns
                    </li>
                  </>
                ) : prob >= 0.4 ? (
                  <>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>👁</span> Monitor account for next 24 hours
                    </li>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>📧</span> Send transaction confirmation to customer
                    </li>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>🔍</span> Queue for analyst review within 4 hours
                    </li>
                  </>
                ) : (
                  <>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>✅</span> Transaction appears legitimate — approve
                    </li>
                    <li className={`text-sm flex gap-2 ${dm("text-gray-700", "text-gray-300")}`}>
                      <span>📊</span> Log for routine audit trail
                    </li>
                  </>
                )}
              </ul>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={`sticky bottom-0 flex justify-between items-center px-6 py-4 border-t ${dm("bg-gray-50 border-gray-200", "bg-gray-800 border-gray-700")}`}>
          <p className={`text-xs ${dm("text-gray-400", "text-gray-500")}`}>
            Generated by FraudBlock AI — {new Date().toLocaleString()}
          </p>
          <button
            onClick={onClose}
            className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
          >
            Close Report
          </button>
        </div>
      </div>
    </div>
  );
};

export default CaseFile;
