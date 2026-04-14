import { VictoryChart, VictoryLine, VictoryTheme } from "victory";

const FraudLineChart = ({ data }) => {
  return (
    <div className="mt-6 bg-white p-6 rounded-xl shadow-sm border border-gray-200">
      <VictoryChart theme={VictoryTheme.material} width={700} height={300}>
        <VictoryLine
          interpolation="monotoneX"
          data={data}
          x="time"
          y="fraudCount"
          style={{
            data: { stroke: "#3b82f6", strokeWidth: 3 },
          }}
        />
      </VictoryChart>
    </div>
  );
};

export default FraudLineChart;
