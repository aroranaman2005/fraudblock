import { useEffect, useState, useRef, useCallback } from "react";
import Navbar from "../components/Navbar";
import SummaryCard from "../components/SummaryCard";
import FraudAlert from "../components/FraudAlert";
import TransactionTable from "../components/TransactionTable";
import TransactionReview from "../components/TransactionReview";
import ModelHealthCard from "../components/ModelHealthCard";
import RiskGauge from "../components/RiskGauge";
import FraudPieChart from "../charts/FraudPieChart";
import RiskDistributionChart from "../charts/RiskDistributionChart";
import ConsentManagementPanel from "../components/ConsentManagementPanel";
import RegistrationRequestsPanel from "../components/RegistrationRequestsPanel";
import {
  HourlyFraudChart,
  TypeFraudChart,
  ProbDistributionChart,
  VelocityChart,
} from "../charts/AnalyticsCharts";
import ABTestingPanel from "../components/ABTestingPanel";
import CaseFile from "../components/CaseFile";
import { socket } from "../websocket";
import { useAuth } from "../context/AuthContext";
import {
  api,
  startSimulation,
  stopSimulation,
  sendSingleTransaction,
  exportCSV,
  getMLAnalytics,
  getNarrativeExplanation,
  compareModels,
} from "../api";

const Dashboard = () => {
  const { user } = useAuth();
  // ── Core state ──────────────────────────────────────────────────────────
  const [transactions, setTransactions] = useState([]);
  const [fraudAlerts, setFraudAlerts] = useState([]);
  const [pendingReviews, setPendingReviews] = useState([]);
  const [total, setTotal] = useState(0);
  const [fraudCount, setFraudCount] = useState(0);
  const [modelHealth, setModelHealth] = useState(null);
  const [stats, setStats] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem("darkMode");
    return saved ? JSON.parse(saved) : false;
  });

  // ── Simulator state ──────────────────────────────────────────────────────
  const [simRunning, setSimRunning] = useState(false);
  const [simSpeed, setSimSpeed] = useState("medium");
  const [simFraudRate, setSimFraudRate] = useState(0.2);
  const [simStats, setSimStats] = useState({
    generated: 0,
    fraudDetected: 0,
    fraudRate: 0,
    avgProbability: 0,
    totalAmount: 0,
  });
  const [velocityData, setVelocityData] = useState([]);
  const velocityRef = useRef({ total: 0, fraud: 0, tick: 0 });

  // ── Analytics state ───────────────────────────────────────────────────────
  const [analyticsData, setAnalyticsData] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  // ── Narrative state ───────────────────────────────────────────────────────
  const [narrative, setNarrative] = useState(null);
  const [narrativeLoading, setNarrativeLoading] = useState(false);

  // ── Case File state ───────────────────────────────────────────────────────
  const [caseFileTx, setCaseFileTx] = useState(null);

  // ── Live velocity ticker ─────────────────────────────────────────────────
  useEffect(() => {
    const ticker = setInterval(() => {
      const v = velocityRef.current;
      const now = new Date().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      setVelocityData((prev) => {
        const next = [...prev, { time: now, total: v.total, fraud: v.fraud }].slice(-30);
        v.total = 0;
        v.fraud = 0;
        return next;
      });
    }, 2000);
    return () => clearInterval(ticker);
  }, []);

  // Persist dark mode
  useEffect(() => {
    localStorage.setItem("darkMode", JSON.stringify(darkMode));
  }, [darkMode]);

  // ── Initial data load ────────────────────────────────────────────────────
  useEffect(() => {
    loadTransactions();
    loadModelHealth();
    loadStats();
    loadPendingReviews();

    // Real-time events
    socket.on("new_transaction", (tx) => {
      setTransactions((prev) => [tx, ...prev].slice(0, 200));
      setTotal((prev) => prev + 1);
      velocityRef.current.total += 1;

      if (tx.fraud) {
        setFraudCount((prev) => prev + 1);
        setFraudAlerts((prev) => [tx, ...prev].slice(0, 15));
        velocityRef.current.fraud += 1;
        if (tx.risk_level === "critical" || tx.risk_level === "high") {
          setPendingReviews((prev) => [tx, ...prev]);
        }
      }
    });

    socket.on("transaction_reviewed", (data) => {
      setPendingReviews((prev) => prev.filter((tx) => tx.id !== data.id));
      setTransactions((prev) =>
        prev.map((tx) =>
          tx.id === data.id
            ? { ...tx, analyst_reviewed: true, analyst_label: data.analyst_label }
            : tx
        )
      );
    });

    socket.on("simulation_stats", (s) => {
      setSimStats(s);
    });

    socket.on("simulation_stopped", (s) => {
      setSimRunning(false);
      setSimStats((prev) => ({ ...prev, ...s }));
    });

    socket.on("simulation_started", () => {
      setSimRunning(true);
    });

    return () => {
      socket.off("new_transaction");
      socket.off("transaction_reviewed");
      socket.off("simulation_stats");
      socket.off("simulation_stopped");
      socket.off("simulation_started");
    };
  }, []);

  // ── Loaders ───────────────────────────────────────────────────────────────
  const loadTransactions = async () => {
    try {
      const res = await api.get("/transactions/all");
      setTransactions(res.data);
      setTotal(res.data.length);
      setFraudCount(res.data.filter((t) => t.fraud).length);
      setFraudAlerts(res.data.filter((t) => t.fraud).slice(0, 15));
    } catch (e) {
      console.error("Error loading transactions:", e);
    }
  };

  const loadModelHealth = async () => {
    try {
      const res = await api.get("/ml/health");
      setModelHealth(res.data);
    } catch (e) {
      console.error("Error loading model health:", e);
    }
  };

  const loadStats = async () => {
    try {
      const res = await api.get("/transactions/stats/summary");
      setStats(res.data);
    } catch (e) {
      console.error("Error loading stats:", e);
    }
  };

  const loadPendingReviews = async () => {
    try {
      const res = await api.get("/transactions/review/pending");
      setPendingReviews(res.data);
    } catch (e) {
      console.error("Error loading reviews:", e);
    }
  };

  const loadAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    try {
      const res = await getMLAnalytics();
      setAnalyticsData(res.data);
    } catch (e) {
      console.error("Analytics error:", e);
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "analytics") loadAnalytics();
  }, [activeTab, loadAnalytics]);

  // ── Review handler ────────────────────────────────────────────────────────
  const handleReviewSubmit = async (transactionId, feedback) => {
    try {
      await api.post(`/transactions/${transactionId}/feedback`, feedback);
      setSelectedTransaction(null);
      setNarrative(null);
      loadPendingReviews();
    } catch (e) {
      console.error("Error submitting feedback:", e);
    }
  };

  // ── Narrative explanation ─────────────────────────────────────────────────
  const loadNarrative = async (tx) => {
    setNarrativeLoading(true);
    setNarrative(null);
    try {
      const res = await getNarrativeExplanation({
        amount: tx.amount,
        type: tx.tr_type,
        oldbalanceOrg: tx.old_balance,
        newbalanceOrig: tx.new_balance,
        oldbalanceDest: tx.oldbalanceDest || 0,
        newbalanceDest: tx.newbalanceDest || 0,
        fraud_probability: tx.probability,
        risk_level: tx.risk_level,
        step: tx.step || 1,
      });
      setNarrative(res.data);
    } catch (e) {
      console.error("Narrative error:", e);
    } finally {
      setNarrativeLoading(false);
    }
  };

  // ── Simulator controls ────────────────────────────────────────────────────
  const handleStartSim = async () => {
    try {
      await startSimulation({ speed: simSpeed, fraud_rate: simFraudRate });
      setSimRunning(true);
    } catch (e) {
      console.error("Error starting simulation:", e);
    }
  };

  const handleStopSim = async () => {
    try {
      await stopSimulation();
      setSimRunning(false);
    } catch (e) {
      console.error("Error stopping simulation:", e);
    }
  };

  const handleFireSingle = async (fraud) => {
    try {
      await sendSingleTransaction(fraud);
    } catch (e) {
      console.error("Single transaction error:", e);
    }
  };

  // ── CSV Export ────────────────────────────────────────────────────────────
  const handleExportCSV = async () => {
    try {
      const res = await exportCSV();
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = `fraud_report_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      console.error("Export error:", e);
    }
  };

  // ── Tab config ────────────────────────────────────────────────────────────
  const tabs = [
    { id: "dashboard", label: "Dashboard", icon: "📊" },
    {
      id: "review",
      label: "Review Queue",
      icon: "🔍",
      badge: pendingReviews.length,
    },
    { id: "simulate", label: "Simulate", icon: "⚡", badge: simRunning ? "LIVE" : null },
    { id: "abtest", label: "A/B Testing", icon: "🔬" },
    { id: "analytics", label: "Analytics", icon: "📈" },
    { id: "model", label: "Model Health", icon: "🤖" },
    ...(user?.role?.name === 'admin' ? [
      { id: "registrations", label: "User Registrations", icon: "👥" },
      { id: "consent", label: "Consent Management", icon: "📋" }
    ] : []),
  ];

  const dm = (light, dark) => (darkMode ? dark : light);
  const card = `p-6 shadow-md rounded-xl ${dm("bg-white", "bg-gray-800")}`;

  return (
    <div className={`min-h-screen transition-colors ${dm("bg-gray-100", "bg-gray-900")}`}>
      <Navbar darkMode={darkMode} setDarkMode={setDarkMode} />

      {/* Case File Modal */}
      {caseFileTx && (
        <CaseFile
          transaction={caseFileTx}
          onClose={() => setCaseFileTx(null)}
          darkMode={darkMode}
        />
      )}

      <div className="px-6 pb-10 pt-6">
        {/* ── Tab Navigation ── */}
        <div className={`flex flex-wrap gap-1 mb-6 border-b ${dm("border-gray-200", "border-gray-700")}`}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 font-medium text-sm transition-all rounded-t-lg ${
                activeTab === tab.id
                  ? `border-b-2 border-blue-500 ${dm("text-blue-600 bg-blue-50", "text-blue-400 bg-blue-900/20")}`
                  : `${dm("text-gray-500 hover:text-gray-700 hover:bg-gray-50", "text-gray-400 hover:text-gray-200 hover:bg-gray-800")}`
              }`}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
              {tab.badge != null && tab.badge !== 0 && (
                <span className={`px-1.5 py-0.5 text-xs rounded-full font-bold ${
                  tab.badge === "LIVE"
                    ? "bg-red-500 text-white animate-pulse"
                    : "bg-red-500 text-white"
                }`}>
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* ═══════════════════════════════════════════════════════
            DASHBOARD TAB
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "dashboard" && (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 mb-6">
              <SummaryCard title="Total Transactions" value={total} icon="📊" darkMode={darkMode} />
              <SummaryCard title="Fraudulent" value={fraudCount} icon="🚨" darkMode={darkMode} />
              <SummaryCard
                title="Fraud Rate"
                value={`${((fraudCount / (total || 1)) * 100).toFixed(2)}%`}
                icon="📈"
                darkMode={darkMode}
              />
              <SummaryCard title="Pending Review" value={pendingReviews.length} icon="⏳" darkMode={darkMode} />
              <SummaryCard
                title="Avg Risk Score"
                value={
                  transactions.length > 0
                    ? `${(
                        (transactions.reduce((s, t) => s + (t.probability || 0), 0) /
                          transactions.length) *
                        100
                      ).toFixed(1)}%`
                    : "—"
                }
                icon="🎯"
                darkMode={darkMode}
              />
            </div>

            {/* Charts Row */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
              <div className={card}>
                <h3 className={`text-lg font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                  Fraud Distribution
                </h3>
                <FraudPieChart total={total} fraud={fraudCount} darkMode={darkMode} />
              </div>
              <div className={card}>
                <h3 className={`text-lg font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                  Risk Level Distribution
                </h3>
                <RiskDistributionChart transactions={transactions} darkMode={darkMode} />
              </div>
            </div>

            {/* Live Velocity */}
            <div className={`${card} mb-6`}>
              <h3 className={`text-lg font-semibold mb-3 ${dm("text-gray-800", "text-white")}`}>
                Live Transaction Velocity
              </h3>
              <VelocityChart data={velocityData} darkMode={darkMode} />
            </div>

            {/* Fraud Alerts */}
            <div className="mb-6">
              <div className="flex justify-between items-center mb-4">
                <h2 className={`text-xl font-bold ${dm("text-gray-800", "text-white")}`}>
                  Real-Time Fraud Alerts
                </h2>
                <button
                  onClick={handleExportCSV}
                  className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-lg transition-colors shadow"
                >
                  ⬇ Export CSV
                </button>
              </div>
              <div className="space-y-2">
                {fraudAlerts.length > 0 ? (
                  fraudAlerts.map((tx) => (
                    <FraudAlert
                      key={tx.id}
                      tx={tx}
                      onReview={() => {
                        setSelectedTransaction(tx);
                        setActiveTab("review");
                        loadNarrative(tx);
                      }}
                      onInvestigate={() => setCaseFileTx(tx)}
                    />
                  ))
                ) : (
                  <div className={`p-4 rounded-lg text-center ${dm("bg-white text-gray-500", "bg-gray-800 text-gray-400")}`}>
                    No fraud alerts at the moment ✅
                  </div>
                )}
              </div>
            </div>

            {/* Transaction Table */}
            <TransactionTable transactions={transactions} darkMode={darkMode} onInvestigate={(tx) => setCaseFileTx(tx)} />
          </>
        )}

        {/* ═══════════════════════════════════════════════════════
            REVIEW QUEUE TAB
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "review" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Pending list */}
            <div className="lg:col-span-1">
              <h2 className={`text-lg font-bold mb-4 ${dm("text-gray-800", "text-white")}`}>
                Pending Reviews ({pendingReviews.length})
              </h2>
              <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
                {pendingReviews.length === 0 ? (
                  <div className={`p-6 rounded-xl text-center ${dm("bg-white text-gray-500", "bg-gray-800 text-gray-400")}`}>
                    No pending reviews ✅
                  </div>
                ) : (
                  pendingReviews.map((tx) => (
                    <div
                      key={tx.id}
                      onClick={() => {
                        setSelectedTransaction(tx);
                        loadNarrative(tx);
                      }}
                      className={`rounded-xl p-4 cursor-pointer border-2 transition-all ${
                        selectedTransaction?.id === tx.id
                          ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                          : dm(
                              "bg-white border-gray-200 hover:border-blue-300 hover:shadow",
                              "bg-gray-800 border-gray-700 hover:border-blue-500"
                            )
                      }`}
                    >
                      <div className="flex justify-between items-start">
                        <div>
                          <p className={`font-semibold text-sm ${dm("text-gray-800", "text-white")}`}>
                            Tx #{tx.id} — Customer {tx.customer_id}
                          </p>
                          <p className={`text-xs mt-0.5 ${dm("text-gray-500", "text-gray-400")}`}>
                            {tx.tr_type} · ${tx.amount?.toLocaleString()}
                          </p>
                        </div>
                        <span className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                          tx.risk_level === "critical" ? "bg-red-600 text-white" :
                          tx.risk_level === "high" ? "bg-orange-500 text-white" :
                          "bg-yellow-400 text-gray-900"
                        }`}>
                          {tx.risk_level?.toUpperCase()}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="flex-1 bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                          <div
                            className="h-1.5 rounded-full bg-red-500"
                            style={{ width: `${(tx.probability || 0) * 100}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono text-red-500 font-bold">
                          {((tx.probability || 0) * 100).toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Review panel */}
            <div className="lg:col-span-2 space-y-4">
              {selectedTransaction ? (
                <>
                  {/* Risk Gauge + Narrative */}
                  <div className={`${card} flex flex-col md:flex-row gap-6 items-start`}>
                    <div className="shrink-0">
                      <RiskGauge
                        probability={selectedTransaction.probability || 0}
                        size={150}
                        darkMode={darkMode}
                      />
                    </div>
                    <div className="flex-1">
                      <h3 className={`font-bold text-lg mb-2 ${dm("text-gray-800", "text-white")}`}>
                        AI Explanation
                      </h3>
                      {narrativeLoading ? (
                        <div className="animate-pulse space-y-2">
                          <div className={`h-3 rounded w-full ${dm("bg-gray-200", "bg-gray-700")}`} />
                          <div className={`h-3 rounded w-5/6 ${dm("bg-gray-200", "bg-gray-700")}`} />
                          <div className={`h-3 rounded w-4/5 ${dm("bg-gray-200", "bg-gray-700")}`} />
                        </div>
                      ) : narrative ? (
                        <div>
                          <p className={`text-sm leading-relaxed ${dm("text-gray-700", "text-gray-300")}`}>
                            {narrative.narrative}
                          </p>
                          {narrative.reasons_list?.length > 0 && (
                            <div className="mt-3">
                              <p className={`text-xs font-semibold uppercase tracking-wide mb-1 ${dm("text-gray-500", "text-gray-400")}`}>
                                Key Factors
                              </p>
                              <ul className="space-y-1">
                                {narrative.reasons_list.map((r, i) => (
                                  <li key={i} className={`text-xs flex items-start gap-1.5 ${dm("text-gray-600", "text-gray-400")}`}>
                                    <span className="text-red-500 shrink-0 mt-0.5">▲</span>
                                    {r}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className={`text-sm ${dm("text-gray-500", "text-gray-400")}`}>
                          Select a transaction to load explanation.
                        </p>
                      )}
                    </div>
                  </div>

                  <TransactionReview
                    transaction={selectedTransaction}
                    onSubmit={handleReviewSubmit}
                    onCancel={() => {
                      setSelectedTransaction(null);
                      setNarrative(null);
                    }}
                    darkMode={darkMode}
                  />
                </>
              ) : (
                <div className={`rounded-xl shadow-md p-12 text-center ${dm("bg-white text-gray-500", "bg-gray-800 text-gray-400")}`}>
                  <div className="text-5xl mb-4">🔍</div>
                  <p className="font-medium">Select a transaction from the left to review it</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════
            SIMULATE TAB
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "simulate" && (
          <div className="space-y-6">
            {/* Control Panel */}
            <div className={card}>
              <div className="flex items-center gap-2 mb-6">
                <span className="text-2xl">⚡</span>
                <h2 className={`text-xl font-bold ${dm("text-gray-800", "text-white")}`}>
                  Transaction Simulator
                </h2>
                {simRunning && (
                  <span className="ml-2 px-3 py-1 bg-red-500 text-white text-xs font-bold rounded-full animate-pulse">
                    LIVE
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                {/* Speed */}
                <div>
                  <label className={`block text-sm font-semibold mb-2 ${dm("text-gray-700", "text-gray-300")}`}>
                    Speed
                  </label>
                  <div className="flex gap-2">
                    {["slow", "medium", "fast"].map((s) => (
                      <button
                        key={s}
                        onClick={() => !simRunning && setSimSpeed(s)}
                        disabled={simRunning}
                        className={`flex-1 py-2 rounded-lg text-sm font-medium capitalize transition-all ${
                          simSpeed === s
                            ? "bg-blue-600 text-white shadow"
                            : dm(
                                "bg-gray-100 text-gray-600 hover:bg-gray-200",
                                "bg-gray-700 text-gray-300 hover:bg-gray-600"
                              )
                        } ${simRunning ? "opacity-50 cursor-not-allowed" : ""}`}
                      >
                        {s === "slow" ? "🐢 Slow" : s === "medium" ? "🚶 Medium" : "⚡ Fast"}
                      </button>
                    ))}
                  </div>
                  <p className={`text-xs mt-1 ${dm("text-gray-400", "text-gray-500")}`}>
                    {simSpeed === "slow" ? "1 tx / 3s" : simSpeed === "medium" ? "1 tx / 1.5s" : "1 tx / 600ms"}
                  </p>
                </div>

                {/* Fraud rate */}
                <div>
                  <label className={`block text-sm font-semibold mb-2 ${dm("text-gray-700", "text-gray-300")}`}>
                    Fraud Rate:{" "}
                    <span className="text-red-500 font-bold">{(simFraudRate * 100).toFixed(0)}%</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={simFraudRate}
                    onChange={(e) => !simRunning && setSimFraudRate(parseFloat(e.target.value))}
                    disabled={simRunning}
                    className="w-full accent-red-500"
                  />
                  <div className={`flex justify-between text-xs ${dm("text-gray-400", "text-gray-500")}`}>
                    <span>0%</span>
                    <span>50%</span>
                    <span>100%</span>
                  </div>
                </div>

                {/* Controls */}
                <div>
                  <label className={`block text-sm font-semibold mb-2 ${dm("text-gray-700", "text-gray-300")}`}>
                    Controls
                  </label>
                  <div className="flex flex-col gap-2">
                    <button
                      onClick={simRunning ? handleStopSim : handleStartSim}
                      className={`w-full py-2.5 rounded-lg font-bold text-white transition-all shadow ${
                        simRunning
                          ? "bg-red-600 hover:bg-red-700"
                          : "bg-green-600 hover:bg-green-700"
                      }`}
                    >
                      {simRunning ? "⏹ Stop Simulation" : "▶ Start Simulation"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Single-shot buttons */}
              <div className={`border-t ${dm("border-gray-100", "border-gray-700")} pt-4`}>
                <p className={`text-sm font-semibold mb-3 ${dm("text-gray-600", "text-gray-400")}`}>
                  Fire Single Test Transaction:
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => handleFireSingle(false)}
                    className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    ✅ Legit Transaction
                  </button>
                  <button
                    onClick={() => handleFireSingle(true)}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    🚨 Fraud Transaction
                  </button>
                </div>
              </div>
            </div>

            {/* Simulation Live Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: "Generated", value: simStats.generated, icon: "📤", color: "text-blue-500" },
                { label: "Fraud Caught", value: simStats.fraudDetected, icon: "🚨", color: "text-red-500" },
                {
                  label: "Fraud Rate",
                  value: `${((simStats.fraudRate || 0) * 100).toFixed(1)}%`,
                  icon: "📊",
                  color: "text-orange-500",
                },
                {
                  label: "Avg Risk Score",
                  value: `${((simStats.avgProbability || 0) * 100).toFixed(1)}%`,
                  icon: "🎯",
                  color: "text-purple-500",
                },
              ].map((s) => (
                <div key={s.label} className={card}>
                  <div className="flex justify-between items-start">
                    <div>
                      <p className={`text-xs font-medium ${dm("text-gray-500", "text-gray-400")}`}>
                        {s.label}
                      </p>
                      <p className={`text-3xl font-black mt-1 ${s.color}`}>{s.value}</p>
                    </div>
                    <span className="text-2xl">{s.icon}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Live Velocity Chart + Recent Alerts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className={card}>
                <h3 className={`font-semibold mb-3 ${dm("text-gray-800", "text-white")}`}>
                  Live Transaction Stream
                </h3>
                <VelocityChart data={velocityData} darkMode={darkMode} />
              </div>
              <div className={card}>
                <h3 className={`font-semibold mb-3 ${dm("text-gray-800", "text-white")}`}>
                  Recent Transactions
                </h3>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {transactions.slice(0, 10).map((tx) => (
                    <div
                      key={tx.id}
                      className={`flex items-center justify-between px-3 py-2 rounded-lg text-sm ${
                        tx.fraud
                          ? dm("bg-red-50", "bg-red-900/20")
                          : dm("bg-green-50", "bg-green-900/20")
                      }`}
                    >
                      <span className={dm("text-gray-700", "text-gray-300")}>
                        {tx.fraud ? "🚨" : "✅"} #{tx.id} · {tx.tr_type} · $
                        {tx.amount?.toLocaleString()}
                      </span>
                      <span className={`font-mono font-bold text-xs ${
                        (tx.probability || 0) > 0.7 ? "text-red-500" :
                        (tx.probability || 0) > 0.4 ? "text-orange-500" : "text-green-500"
                      }`}>
                        {((tx.probability || 0) * 100).toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════
            A/B TESTING TAB
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "abtest" && (
          <ABTestingPanel darkMode={darkMode} transactions={transactions} />
        )}

        {/* ═══════════════════════════════════════════════════════
            ANALYTICS TAB
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "analytics" && (
          <div className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className={`text-xl font-bold ${dm("text-gray-800", "text-white")}`}>
                Advanced Analytics
              </h2>
              <div className="flex gap-3">
                <button
                  onClick={loadAnalytics}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${dm(
                    "bg-white border border-gray-200 text-gray-700 hover:bg-gray-50",
                    "bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700"
                  )}`}
                >
                  🔄 Refresh
                </button>
                <button
                  onClick={handleExportCSV}
                  className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-lg"
                >
                  ⬇ Export CSV
                </button>
              </div>
            </div>

            {analyticsLoading ? (
              <div className={`p-16 text-center rounded-xl ${dm("bg-white", "bg-gray-800")}`}>
                <div className="text-4xl mb-3 animate-spin">⚙️</div>
                <p className={dm("text-gray-500", "text-gray-400")}>Loading analytics...</p>
              </div>
            ) : analyticsData ? (
              <>
                {/* KPI Row */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[
                    {
                      label: "Total (ML Logs)",
                      value: analyticsData.total_predictions?.toLocaleString() || "0",
                      icon: "📦",
                    },
                    {
                      label: "Fraud Detected",
                      value: analyticsData.fraud_total?.toLocaleString() || "0",
                      icon: "🚨",
                    },
                    {
                      label: "ML Fraud Rate",
                      value: `${((analyticsData.fraud_rate || 0) * 100).toFixed(2)}%`,
                      icon: "📉",
                    },
                    {
                      label: "Avg Probability",
                      value: `${((analyticsData.avg_probability || 0) * 100).toFixed(1)}%`,
                      icon: "🎯",
                    },
                  ].map((k) => (
                    <div key={k.label} className={card}>
                      <div className="flex justify-between">
                        <div>
                          <p className={`text-xs font-medium ${dm("text-gray-500", "text-gray-400")}`}>
                            {k.label}
                          </p>
                          <p className={`text-2xl font-black mt-1 ${dm("text-gray-800", "text-white")}`}>
                            {k.value}
                          </p>
                        </div>
                        <span className="text-xl">{k.icon}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Charts row 1 */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className={card}>
                    <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                      Fraud by Hour of Day
                    </h3>
                    <HourlyFraudChart
                      data={analyticsData.hourly_distribution || []}
                      darkMode={darkMode}
                    />
                  </div>
                  <div className={card}>
                    <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                      Fraud Rate by Transaction Type
                    </h3>
                    <TypeFraudChart
                      data={analyticsData.type_breakdown || []}
                      darkMode={darkMode}
                    />
                  </div>
                </div>

                {/* Charts row 2 */}
                <div className={card}>
                  <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                    Fraud Probability Distribution
                  </h3>
                  <ProbDistributionChart
                    data={analyticsData.probability_distribution || []}
                    darkMode={darkMode}
                  />
                </div>
              </>
            ) : (
              <div className={`p-12 text-center rounded-xl ${dm("bg-white text-gray-500", "bg-gray-800 text-gray-400")}`}>
                <p>No ML prediction logs found yet. Run the simulation to generate data.</p>
              </div>
            )}

            {/* Live Session Analytics (from DB) */}
            <div className={card}>
              <h3 className={`font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                Current Session Summary
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: "Total Transactions", value: total },
                  { label: "Fraud Detected", value: fraudCount },
                  { label: "Fraud Rate", value: `${((fraudCount / (total || 1)) * 100).toFixed(2)}%` },
                  {
                    label: "Review Backlog",
                    value: pendingReviews.length,
                  },
                ].map((s) => (
                  <div key={s.label} className={`p-4 rounded-lg ${dm("bg-gray-50", "bg-gray-700/50")}`}>
                    <p className={`text-xs font-medium ${dm("text-gray-500", "text-gray-400")}`}>
                      {s.label}
                    </p>
                    <p className={`text-2xl font-black mt-1 ${dm("text-gray-900", "text-white")}`}>
                      {s.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════
            MODEL HEALTH TAB
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "model" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ModelHealthCard health={modelHealth} darkMode={darkMode} />

            <div className={card}>
              <h3 className={`text-lg font-semibold mb-4 ${dm("text-gray-800", "text-white")}`}>
                System Statistics
              </h3>
              <div className="space-y-3">
                {[
                  ["Total Transactions", total],
                  ["Fraud Detected", fraudCount],
                  [
                    "Fraud Rate",
                    `${((fraudCount / (total || 1)) * 100).toFixed(2)}%`,
                  ],
                  ["Pending Reviews", pendingReviews.length],
                  [
                    "Avg Risk Score",
                    transactions.length > 0
                      ? `${((transactions.reduce((s, t) => s + (t.probability || 0), 0) / transactions.length) * 100).toFixed(1)}%`
                      : "—",
                  ],
                  ["Model Version", modelHealth?.model_version || "—"],
                  ["ML Service Status", modelHealth?.status || "—"],
                  [
                    "Drift Status",
                    modelHealth?.drift_status === "healthy"
                      ? "✅ Healthy"
                      : modelHealth?.drift_status
                      ? `⚠️ ${modelHealth.drift_status}`
                      : "—",
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between">
                    <span className={dm("text-gray-500", "text-gray-400")}>{label}</span>
                    <span className={`font-semibold ${dm("text-gray-800", "text-white")}`}>
                      {value}
                    </span>
                  </div>
                ))}
              </div>

              <div className={`mt-6 pt-4 border-t ${dm("border-gray-100", "border-gray-700")}`}>
                <button
                  onClick={loadModelHealth}
                  className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
                >
                  🔄 Refresh Health
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════
            CONSENT MANAGEMENT TAB (Admin Only)
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "consent" && user?.role?.name === 'admin' && (
          <ConsentManagementPanel />
        )}

        {/* ═══════════════════════════════════════════════════════
            REGISTRATION REQUESTS TAB (Admin Only)
        ═══════════════════════════════════════════════════════ */}
        {activeTab === "registrations" && user?.role?.name === 'admin' && (
          <RegistrationRequestsPanel />
        )}
      </div>
    </div>
  );
};

export default Dashboard;
