import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  LineChart, Line, CartesianGrid, Legend, Cell
} from "recharts";

// ─────────────────────────────────────────────
// Hourly Fraud Distribution Bar Chart
// ─────────────────────────────────────────────
export const HourlyFraudChart = ({ data = [], darkMode = false }) => {
  const textColor = darkMode ? "#9ca3af" : "#6b7280";
  const gridColor = darkMode ? "#374151" : "#e5e7eb";

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
          <XAxis
            dataKey="hour"
            tick={{ fill: textColor, fontSize: 11 }}
            tickFormatter={(h) => `${h}:00`}
            interval={3}
          />
          <YAxis tick={{ fill: textColor, fontSize: 11 }} />
          <Tooltip
            contentStyle={{
              backgroundColor: darkMode ? "#1f2937" : "#fff",
              border: "none",
              borderRadius: 8,
              boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
            }}
            itemStyle={{ color: darkMode ? "#f3f4f6" : "#374151" }}
            formatter={(v, name) => [v, name === "fraud" ? "Fraud" : "Total"]}
            labelFormatter={(h) => `Hour ${h}:00`}
          />
          <Legend wrapperStyle={{ color: textColor, fontSize: 12 }} />
          <Bar dataKey="total" name="Total" fill="#3b82f6" radius={[3, 3, 0, 0]} opacity={0.6} />
          <Bar dataKey="fraud" name="Fraud" fill="#ef4444" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

// ─────────────────────────────────────────────
// Transaction Type Fraud Rate Bar Chart
// ─────────────────────────────────────────────
export const TypeFraudChart = ({ data = [], darkMode = false }) => {
  const textColor = darkMode ? "#9ca3af" : "#6b7280";
  const gridColor = darkMode ? "#374151" : "#e5e7eb";
  const COLORS = ["#ef4444", "#f97316", "#f59e0b", "#10b981", "#3b82f6", "#8b5cf6"];

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 4, right: 16, left: 10, bottom: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: textColor, fontSize: 11 }}
            tickFormatter={(v) => `${(v * 100).toFixed(0)}%`}
            domain={[0, 1]}
          />
          <YAxis
            dataKey="type"
            type="category"
            tick={{ fill: textColor, fontSize: 11 }}
            width={80}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: darkMode ? "#1f2937" : "#fff",
              border: "none",
              borderRadius: 8,
            }}
            itemStyle={{ color: darkMode ? "#f3f4f6" : "#374151" }}
            formatter={(v) => [`${(v * 100).toFixed(1)}%`, "Fraud Rate"]}
          />
          <Bar dataKey="fraud_rate" name="Fraud Rate" radius={[0, 4, 4, 0]}>
            {data.map((_, i) => (
              <Cell key={i} fill={COLORS[i % COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

// ─────────────────────────────────────────────
// Probability Distribution Chart
// ─────────────────────────────────────────────
export const ProbDistributionChart = ({ data = [], darkMode = false }) => {
  const textColor = darkMode ? "#9ca3af" : "#6b7280";
  const gridColor = darkMode ? "#374151" : "#e5e7eb";

  const colorForBucket = (bucket) => {
    const idx = parseInt(bucket.split("-")[0]) / 10;
    if (idx < 2) return "#10b981";
    if (idx < 4) return "#84cc16";
    if (idx < 6) return "#f59e0b";
    if (idx < 8) return "#f97316";
    return "#ef4444";
  };

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
          <XAxis dataKey="bucket" tick={{ fill: textColor, fontSize: 10 }} />
          <YAxis tick={{ fill: textColor, fontSize: 11 }} />
          <Tooltip
            contentStyle={{
              backgroundColor: darkMode ? "#1f2937" : "#fff",
              border: "none",
              borderRadius: 8,
            }}
            itemStyle={{ color: darkMode ? "#f3f4f6" : "#374151" }}
            formatter={(v) => [v, "Transactions"]}
            labelFormatter={(l) => `Probability: ${l}`}
          />
          <Bar dataKey="count" name="Transactions" radius={[4, 4, 0, 0]}>
            {data.map((entry, i) => (
              <Cell key={i} fill={colorForBucket(entry.bucket)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

// ─────────────────────────────────────────────
// Live Transaction Velocity Line Chart
// ─────────────────────────────────────────────
export const VelocityChart = ({ data = [], darkMode = false }) => {
  const textColor = darkMode ? "#9ca3af" : "#6b7280";
  const gridColor = darkMode ? "#374151" : "#e5e7eb";

  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
          <XAxis dataKey="time" tick={{ fill: textColor, fontSize: 10 }} />
          <YAxis tick={{ fill: textColor, fontSize: 11 }} />
          <Tooltip
            contentStyle={{
              backgroundColor: darkMode ? "#1f2937" : "#fff",
              border: "none",
              borderRadius: 8,
            }}
            itemStyle={{ color: darkMode ? "#f3f4f6" : "#374151" }}
          />
          <Line
            type="monotoneX"
            dataKey="total"
            name="Transactions"
            stroke="#3b82f6"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            type="monotoneX"
            dataKey="fraud"
            name="Fraud"
            stroke="#ef4444"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Legend wrapperStyle={{ color: textColor, fontSize: 12 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
