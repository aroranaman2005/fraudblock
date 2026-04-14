const SummaryCard = ({ title, value, icon, trend, darkMode }) => {
  return (
    <div className={`p-6 rounded-xl shadow-sm border transition-all hover:shadow-md ${
      darkMode 
        ? 'bg-gray-800 border-gray-700' 
        : 'bg-white border-gray-200'
    }`}>
      <div className="flex justify-between items-start">
        <div>
          <h3 className={`text-sm font-medium ${
            darkMode ? 'text-gray-400' : 'text-gray-600'
          }`}>
            {title}
          </h3>
          <p className={`text-3xl font-bold mt-2 ${
            darkMode ? 'text-white' : 'text-gray-900'
          }`}>
            {value}
          </p>
          {trend !== undefined && (
            <p className={`text-xs mt-1 ${
              trend >= 0 ? 'text-green-500' : 'text-red-500'
            }`}>
              {trend >= 0 ? '↑' : '↓'} {Math.abs(trend)}% from last hour
            </p>
          )}
        </div>
        {icon && (
          <span className="text-2xl">{icon}</span>
        )}
      </div>
    </div>
  );
};

export default SummaryCard;
