import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";

/**
 * RiskDistributionChart component for visualizing risk level distribution
 * Implements Phase 9 of the roadmap: Risk visualization
 */
const RiskDistributionChart = ({ transactions, viewType = "pie", darkMode }) => {
  // Calculate risk distribution from transactions
  const calculateDistribution = () => {
    if (!transactions || transactions.length === 0) {
      return [
        { name: "Minimal", value: 0, color: "#10B981" },
        { name: "Low", value: 0, color: "#84CC16" },
        { name: "Medium", value: 0, color: "#FBBF24" },
        { name: "High", value: 0, color: "#F97316" },
        { name: "Critical", value: 0, color: "#EF4444" }
      ];
    }

    const counts = {
      minimal: 0,
      low: 0,
      medium: 0,
      high: 0,
      critical: 0
    };

    transactions.forEach((tx) => {
      const level = tx.risk_level?.toLowerCase() || "minimal";
      if (counts.hasOwnProperty(level)) {
        counts[level]++;
      }
    });

    return [
      { name: "Minimal", value: counts.minimal, color: "#10B981" },
      { name: "Low", value: counts.low, color: "#84CC16" },
      { name: "Medium", value: counts.medium, color: "#FBBF24" },
      { name: "High", value: counts.high, color: "#F97316" },
      { name: "Critical", value: counts.critical, color: "#EF4444" }
    ];
  };

  const data = calculateDistribution();
  const total = data.reduce((acc, item) => acc + item.value, 0);

  // Calculate probability distribution (binned)
  const calculateProbabilityBins = () => {
    if (!transactions || transactions.length === 0) return [];

    const bins = [
      { range: "0-10%", min: 0, max: 0.1, count: 0 },
      { range: "10-20%", min: 0.1, max: 0.2, count: 0 },
      { range: "20-30%", min: 0.2, max: 0.3, count: 0 },
      { range: "30-40%", min: 0.3, max: 0.4, count: 0 },
      { range: "40-50%", min: 0.4, max: 0.5, count: 0 },
      { range: "50-60%", min: 0.5, max: 0.6, count: 0 },
      { range: "60-70%", min: 0.6, max: 0.7, count: 0 },
      { range: "70-80%", min: 0.7, max: 0.8, count: 0 },
      { range: "80-90%", min: 0.8, max: 0.9, count: 0 },
      { range: "90-100%", min: 0.9, max: 1.0, count: 0 }
    ];

    transactions.forEach((tx) => {
      const prob = tx.probability || 0;
      for (const bin of bins) {
        if (prob >= bin.min && prob < bin.max) {
          bin.count++;
          break;
        }
        // Handle edge case for 100%
        if (prob === 1.0 && bin.max === 1.0) {
          bin.count++;
          break;
        }
      }
    });

    return bins;
  };

  const probabilityData = calculateProbabilityBins();

  const CustomTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
      const item = payload[0];
      const percentage = total > 0 ? ((item.value / total) * 100).toFixed(1) : 0;
      return (
        <div className="bg-white p-3 shadow-lg rounded-lg border">
          <p className="font-medium" style={{ color: item.payload.color }}>
            {item.name}
          </p>
          <p className="text-sm text-gray-600">
            Count: {item.value}
          </p>
          <p className="text-sm text-gray-600">
            Percentage: {percentage}%
          </p>
        </div>
      );
    }
    return null;
  };

  const BarTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-white p-3 shadow-lg rounded-lg border">
          <p className="font-medium text-gray-700">
            {payload[0].payload.range}
          </p>
          <p className="text-sm text-gray-600">
            Transactions: {payload[0].value}
          </p>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-semibold">Risk Distribution</h3>
        <div className="text-sm text-gray-500">
          Total: {total} transactions
        </div>
      </div>

      {total === 0 ? (
        <div className="h-64 flex items-center justify-center text-gray-400">
          No transaction data available
        </div>
      ) : viewType === "pie" ? (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                cx="50%"
                cy="50%"
                innerRadius={60}
                outerRadius={100}
                paddingAngle={2}
                dataKey="value"
                label={({ name, percent }) => 
                  percent > 0.05 ? `${name} ${(percent * 100).toFixed(0)}%` : ""
                }
                labelLine={false}
              >
                {data.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip content={<CustomTooltip />} />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={probabilityData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis 
                dataKey="range" 
                tick={{ fontSize: 10 }}
                angle={-45}
                textAnchor="end"
                height={60}
              />
              <YAxis />
              <Tooltip content={<BarTooltip />} />
              <Bar 
                dataKey="count" 
                fill="#3B82F6"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Summary Stats */}
      <div className="mt-4 grid grid-cols-5 gap-2">
        {data.map((item) => (
          <div 
            key={item.name}
            className="text-center p-2 rounded-lg"
            style={{ backgroundColor: `${item.color}20` }}
          >
            <div 
              className="text-lg font-bold"
              style={{ color: item.color }}
            >
              {item.value}
            </div>
            <div className="text-xs text-gray-600">{item.name}</div>
          </div>
        ))}
      </div>

      {/* Risk Breakdown Bar */}
      {total > 0 && (
        <div className="mt-4">
          <div className="h-4 rounded-full overflow-hidden flex">
            {data.map((item, idx) => {
              const width = (item.value / total) * 100;
              if (width === 0) return null;
              return (
                <div
                  key={idx}
                  style={{ 
                    width: `${width}%`, 
                    backgroundColor: item.color 
                  }}
                  className="h-full transition-all duration-300"
                  title={`${item.name}: ${item.value} (${width.toFixed(1)}%)`}
                />
              );
            })}
          </div>
          <div className="flex justify-between mt-1 text-xs text-gray-500">
            <span>Lower Risk</span>
            <span>Higher Risk</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default RiskDistributionChart;
