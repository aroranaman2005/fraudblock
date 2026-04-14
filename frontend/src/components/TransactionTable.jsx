const TransactionTable = ({ transactions, darkMode, onInvestigate }) => {
  if (!transactions || transactions.length === 0) {
    return (
      <div className={`mt-6 p-8 text-center rounded-xl ${
        darkMode ? 'bg-gray-800 text-gray-400' : 'bg-white text-gray-500'
      }`}>
        No transactions to display
      </div>
    );
  }

  return (
    <div className={`mt-6 rounded-xl shadow-md overflow-hidden ${
      darkMode ? 'bg-gray-800' : 'bg-white'
    }`}>
      <table className="w-full">
        <thead className={darkMode ? 'bg-gray-700' : 'bg-blue-600'}>
          <tr>
            <th className="p-3 text-left text-white font-semibold">Customer</th>
            <th className="p-3 text-left text-white font-semibold">Amount</th>
            <th className="p-3 text-left text-white font-semibold">Location</th>
            <th className="p-3 text-left text-white font-semibold">Type</th>
            <th className="p-3 text-center text-white font-semibold">Fraud</th>
            <th className="p-3 text-center text-white font-semibold">Probability</th>
            <th className="p-3 text-center text-white font-semibold">Risk</th>
            {onInvestigate && <th className="p-3 text-center text-white font-semibold">Action</th>}
          </tr>
        </thead>
        <tbody>
          {transactions.map((tx, idx) => (
            <tr 
              key={tx.id} 
              className={`border-b transition-colors ${
                darkMode 
                  ? 'border-gray-700 hover:bg-gray-700' 
                  : 'border-gray-100 hover:bg-gray-50'
              } ${tx.fraud ? (darkMode ? 'bg-red-900/20' : 'bg-red-50') : ''}`}
            >
              <td className={`p-3 ${darkMode ? 'text-gray-200' : 'text-gray-800'}`}>
                {tx.customer_id}
              </td>
              <td className={`p-3 font-medium ${darkMode ? 'text-gray-200' : 'text-gray-800'}`}>
                ${tx.amount?.toLocaleString()}
              </td>
              <td className={`p-3 ${darkMode ? 'text-gray-300' : 'text-gray-600'}`}>
                {tx.location}
              </td>
              <td className={`p-3 ${darkMode ? 'text-gray-300' : 'text-gray-600'}`}>
                <span className={`px-2 py-1 rounded text-xs font-medium ${
                  tx.tr_type === 'TRANSFER' ? 'bg-purple-100 text-purple-700' :
                  tx.tr_type === 'CASH_OUT' ? 'bg-orange-100 text-orange-700' :
                  tx.tr_type === 'PAYMENT' ? 'bg-blue-100 text-blue-700' :
                  'bg-gray-100 text-gray-700'
                }`}>
                  {tx.tr_type}
                </span>
              </td>
              <td className="p-3 text-center">
                {tx.fraud ? (
                  <span className="px-2 py-1 bg-red-100 text-red-700 rounded-full text-xs font-bold">
                    ⚠ YES
                  </span>
                ) : (
                  <span className="px-2 py-1 bg-green-100 text-green-700 rounded-full text-xs font-bold">
                    ✓ NO
                  </span>
                )}
              </td>
              <td className="p-3 text-center">
                <span className={`font-mono font-bold ${
                  tx.probability > 0.7 ? 'text-red-500' :
                  tx.probability > 0.4 ? 'text-orange-500' :
                  'text-green-500'
                }`}>
                  {((tx.probability || 0) * 100).toFixed(1)}%
                </span>
              </td>
              <td className="p-3 text-center">
                <span className={`px-2 py-1 rounded text-xs font-medium ${
                  tx.risk_level === 'critical' ? 'bg-red-600 text-white' :
                  tx.risk_level === 'high' ? 'bg-orange-500 text-white' :
                  tx.risk_level === 'medium' ? 'bg-yellow-500 text-white' :
                  tx.risk_level === 'low' ? 'bg-blue-500 text-white' :
                  'bg-gray-400 text-white'
                }`}>
                  {tx.risk_level?.toUpperCase() || 'N/A'}
                </span>
              </td>
              {onInvestigate && (
                <td className="p-3 text-center">
                  <button
                    onClick={() => onInvestigate(tx)}
                    className="px-2 py-1 bg-purple-600 hover:bg-purple-700 text-white text-xs font-medium rounded transition"
                  >
                    📋 Case File
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default TransactionTable;
