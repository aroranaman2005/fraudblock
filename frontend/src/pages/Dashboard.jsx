import { useEffect, useState, useRef, useCallback } from "react";
import Navbar from "../components/Navbar";
import SummaryCard from "../components/SummaryCard";
import FraudAlert from "../components/FraudAlert";
import TransactionTable from "../components/TransactionTable";
import ModelHealthCard from "../components/ModelHealthCard";
import FraudPieChart from "../charts/FraudPieChart";
import RiskDistributionChart from "../charts/RiskDistributionChart";
import ConsentManagementPanel from "../components/ConsentManagementPanel";
import RegistrationRequestsPanel from "../components/RegistrationRequestsPanel";
import { VelocityChart } from "../charts/AnalyticsCharts";
import CaseFile from "../components/CaseFile";
import { socket } from "../websocket";
import { useAuth } from "../context/AuthContext";
import {
  api,
  startSimulation,
  stopSimulation,
  getSimulationStatus,
  sendSingleTransaction,
  exportCSV,
  importTransactionsFile,
} from "../api";

const Dashboard = () => {
  const { user } = useAuth();
  // ── Core state ──────────────────────────────────────────────────────────
  const [transactions, setTransactions] = useState([]);
  const [fraudAlerts, setFraudAlerts] = useState([]);
  const [total, setTotal] = useState(0);
  const [fraudCount, setFraudCount] = useState(0);
  const [modelHealth, setModelHealth] = useState(null);
  const [stats, setStats] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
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

  // ── Bulk file screening state ───────────────────────────────────────────
  const [bulkFile, setBulkFile] = useState(null);
  const [bulkImportLoading, setBulkImportLoading] = useState(false);
  const [bulkImportResult, setBulkImportResult] = useState(null);
  const [bulkImportError, setBulkImportError] = useState("");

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
    loadSimulationStatus();

    // Real-time events
    socket.on("new_transaction", (tx) => {
      setTransactions((prev) => [tx, ...prev].slice(0, 200));
      setTotal((prev) => prev + 1);
      velocityRef.current.total += 1;

      if (tx.fraud) {
        setFraudCount((prev) => prev + 1);
        setFraudAlerts((prev) => [tx, ...prev].slice(0, 15));
        velocityRef.current.fraud += 1;
      }
    });

    socket.on("simulation_stats", (s) => {
      setSimStats(s);
      if (s.isRunning !== undefined) setSimRunning(s.isRunning);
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

  // ── Simulator controls ────────────────────────────────────────────────────
  const loadSimulationStatus = async () => {
    try {
      const res = await getSimulationStatus();
      if (res.data?.isRunning) {
        setSimRunning(true);
        setSimStats(res.data);
      }
    } catch (e) {
      // Simulator status endpoint not critical
    }
  };

  const handleStartSim = async () => {
    try {
      const res = await startSimulation({ speed: simSpeed, fraud_rate: simFraudRate });
      setSimRunning(true);
      if (res.data?.stats) setSimStats(res.data.stats);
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

  const handleDownloadTemplate = () => {
    const templateRows = [
      [
        "customer_id",
        "amount",
        "old_balance",
        "new_balance",
        "location",
        "type",
        "step",
        "oldbalanceDest",
        "newbalanceDest",
      ],
      ["1001", "250000", "250000", "0", "US", "TRANSFER", "1", "0", "0"],
      ["1002", "98000", "100000", "2000", "US", "CASH_OUT", "2", "0", "0"],
    ];

    const csv = templateRows.map((row) => row.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fraudblock_csv_template.csv";
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const handleBulkImport = async () => {
    if (!bulkFile) return;

    setBulkImportLoading(true);
    setBulkImportError("");

    try {
      const res = await importTransactionsFile(bulkFile);
      setBulkImportResult(res.data);
    } catch (e) {
      setBulkImportError(e.response?.data?.message || e.message || "Bulk import failed");
    } finally {
      setBulkImportLoading(false);
    }
  };

  // ── Tab config ────────────────────────────────────────────────────────────
  const tabs = [
    { id: "dashboard", label: "Dashboard", icon: "📊" },
    { id: "simulate", label: "Simulate", icon: "⚡", badge: simRunning ? "LIVE" : null },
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
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              <SummaryCard title="Total Transactions" value={total} icon="📊" darkMode={darkMode} />
              <SummaryCard title="Fraudulent" value={fraudCount} icon="🚨" darkMode={darkMode} />
              <SummaryCard
                title="Fraud Rate"
                value={`${((fraudCount / (total || 1)) * 100).toFixed(2)}%`}
                icon="📈"
                darkMode={darkMode}
              />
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

            {/* Bulk File Screening */}
            <div className={`${card} mb-6`}>
              <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <h3 className={`text-lg font-semibold ${dm("text-gray-800", "text-white")}`}>
                    Bulk File Screening
                  </h3>
                  <p className={`text-sm mt-1 ${dm("text-gray-500", "text-gray-400")}`}>
                    Upload a CSV or Excel file and scan every row for fraud.
                  </p>
                </div>
                <div className="flex flex-col gap-3 w-full lg:w-auto lg:min-w-90">
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    onChange={(e) => setBulkFile(e.target.files?.[0] || null)}
                    className={`block w-full text-sm rounded-lg border ${dm("border-gray-300 bg-white text-gray-700", "border-gray-600 bg-gray-900 text-gray-200")} file:mr-4 file:rounded-md file:border-0 file:bg-blue-600 file:px-4 file:py-2 file:text-white hover:file:bg-blue-700`}
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={handleDownloadTemplate}
                      className="flex-1 px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors shadow"
                    >
                      Download Template
                    </button>
                    <button
                      onClick={handleBulkImport}
                      disabled={!bulkFile || bulkImportLoading}
                      className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white text-sm font-medium rounded-lg transition-colors shadow"
                    >
                      {bulkImportLoading ? "Scanning file..." : "Scan File"}
                    </button>
                  </div>
                </div>
              </div>

              {bulkImportError && (
                <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                  {bulkImportError}
                </div>
              )}

              {bulkImportResult && (
                <div className="mt-6 space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className={`p-3 rounded-lg ${dm("bg-gray-50", "bg-gray-700")}`}>
                      <div className={`text-xs ${dm("text-gray-500", "text-gray-400")}`}>Rows</div>
                      <div className={`text-xl font-bold ${dm("text-gray-800", "text-white")}`}>{bulkImportResult.total_rows || 0}</div>
                    </div>
                    <div className={`p-3 rounded-lg ${dm("bg-gray-50", "bg-gray-700")}`}>
                      <div className={`text-xs ${dm("text-gray-500", "text-gray-400")}`}>Processed</div>
                      <div className={`text-xl font-bold ${dm("text-gray-800", "text-white")}`}>{bulkImportResult.processed_rows || 0}</div>
                    </div>
                    <div className={`p-3 rounded-lg ${dm("bg-gray-50", "bg-gray-700")}`}>
                      <div className={`text-xs ${dm("text-gray-500", "text-gray-400")}`}>Frauds Found</div>
                      <div className={`text-xl font-bold text-red-500`}>{bulkImportResult.fraud_count || 0}</div>
                    </div>
                    <div className={`p-3 rounded-lg ${dm("bg-gray-50", "bg-gray-700")}`}>
                      <div className={`text-xs ${dm("text-gray-500", "text-gray-400")}`}>Errors</div>
                      <div className={`text-xl font-bold ${bulkImportResult.errors?.length ? "text-amber-500" : dm("text-gray-800", "text-white")}`}>
                        {bulkImportResult.errors?.length || 0}
                      </div>
                    </div>
                  </div>

                  {bulkImportResult.frauds?.length > 0 ? (
                    <div className={`overflow-x-auto rounded-lg border ${dm("border-gray-200", "border-gray-700")}`}>
                      <table className="min-w-full text-sm">
                        <thead className={dm("bg-gray-50 text-gray-600", "bg-gray-800 text-gray-300")}>
                          <tr>
                            <th className="px-4 py-3 text-left">Row</th>
                            <th className="px-4 py-3 text-left">Customer</th>
                            <th className="px-4 py-3 text-left">Amount</th>
                            <th className="px-4 py-3 text-left">Probability</th>
                            <th className="px-4 py-3 text-left">Threshold</th>
                            <th className="px-4 py-3 text-left">Risk</th>
                            <th className="px-4 py-3 text-left">Action</th>
                          </tr>
                        </thead>
                        <tbody className={dm("bg-white text-gray-700", "bg-gray-900 text-gray-200")}>
                          {bulkImportResult.frauds.map((fraud) => (
                            <tr key={`${fraud.row_number}-${fraud.transaction_id}`} className={dm("border-t border-gray-100", "border-t border-gray-800")}>
                              <td className="px-4 py-3">{fraud.row_number}</td>
                              <td className="px-4 py-3">{fraud.customer_id}</td>
                              <td className="px-4 py-3">${Number(fraud.amount || 0).toLocaleString()}</td>
                              <td className="px-4 py-3">{((fraud.probability || 0) * 100).toFixed(1)}%</td>
                              <td className="px-4 py-3">{Number(fraud.threshold || 0).toFixed(3)}</td>
                              <td className="px-4 py-3 capitalize">{fraud.risk_level || "unknown"}</td>
                              <td className="px-4 py-3 capitalize">{fraud.recommended_action || "review"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className={`p-4 rounded-lg text-sm ${dm("bg-green-50 text-green-700", "bg-green-900/20 text-green-300")}`}>
                      No frauds were flagged in this file.
                    </div>
                  )}

                  {bulkImportResult.errors?.length > 0 && (
                    <div className={`p-4 rounded-lg ${dm("bg-yellow-50 border border-yellow-200", "bg-yellow-900/20 border border-yellow-800")}`}>
                      <h4 className={`font-semibold mb-2 ${dm("text-yellow-700", "text-yellow-300")}`}>Row Errors</h4>
                      <div className="space-y-1 text-sm">
                        {bulkImportResult.errors.slice(0, 8).map((error, index) => (
                          <div key={`${error.row_number}-${index}`} className={dm("text-yellow-800", "text-yellow-200")}>
                            Row {error.row_number}: {error.message}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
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
                  [
                    "Avg Risk Score",
                    transactions.length > 0
                      ? `${((transactions.reduce((s, t) => s + (t.probability || 0), 0) / transactions.length) * 100).toFixed(1)}%`
                      : "—",
                  ],
                  ["Model Version", modelHealth?.model_version || "—"],
                  ["ML Service Status", modelHealth?.status || "—"],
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
