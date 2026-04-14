import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from "recharts";

const FraudPieChart = ({ total, fraud, darkMode }) => {
  const safe = total - fraud;
  
  const data = [
    { name: "Fraudulent", value: fraud, color: "#ef4444" },
    { name: "Safe", value: safe, color: "#10b981" },
  ];

  // Handle case when there's no data
  if (total === 0) {
    return (
      <div className={`flex items-center justify-center h-64 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
        No transaction data yet
      </div>
    );
  }

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            innerRadius={60}
            outerRadius={90}
            paddingAngle={3}
            dataKey="value"
            label={({ name, percent }) => `${name}: ${(percent * 100).toFixed(0)}%`}
            labelLine={{ stroke: darkMode ? '#9ca3af' : '#6b7280' }}
          >
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip 
            contentStyle={{ 
              backgroundColor: darkMode ? '#1f2937' : '#fff',
              border: 'none',
              borderRadius: '8px',
              boxShadow: '0 4px 6px rgba(0,0,0,0.1)'
            }}
            itemStyle={{ color: darkMode ? '#f3f4f6' : '#374151' }}
          />
          <Legend 
            wrapperStyle={{ color: darkMode ? '#f3f4f6' : '#374151' }}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
};

export default FraudPieChart;
