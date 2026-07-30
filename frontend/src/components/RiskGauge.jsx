/**
 * RiskGauge — Animated circular gauge showing fraud probability.
 * Color transitions: green → yellow → orange → red based on probability.
 */
const RiskGauge = ({ probability = 0, threshold = 0.5, size = 160, darkMode = false }) => {
  const p = Math.max(0, Math.min(1, probability));
  const decisionThreshold = Number.isFinite(threshold) ? threshold : 0.5;
  const pct = p * 100;

  // SVG arc geometry
  const radius = (size / 2) * 0.78;
  const cx = size / 2;
  const cy = size / 2;
  const strokeWidth = size * 0.1;

  // Arc from -210° to +30° (240° sweep, starting bottom-left)
  const startAngle = -210;
  const totalSweep = 240;
  const endAngle = startAngle + totalSweep * p;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const arcX = (angle) => cx + radius * Math.cos(toRad(angle));
  const arcY = (angle) => cy + radius * Math.sin(toRad(angle));

  const describeArc = (start, end) => {
    if (Math.abs(end - start) < 0.01) return "";
    const s = { x: arcX(start), y: arcY(start) };
    const e = { x: arcX(end), y: arcY(end) };
    const largeArc = end - start > 180 ? 1 : 0;
    return `M ${s.x} ${s.y} A ${radius} ${radius} 0 ${largeArc} 1 ${e.x} ${e.y}`;
  };

  // Color based on probability
  const getColor = () => {
    if (p < 0.2) return "#10b981"; // green
    if (p < 0.4) return "#84cc16"; // lime
    if (p < 0.6) return "#f59e0b"; // amber
    if (p < 0.8) return "#f97316"; // orange
    return "#ef4444";              // red
  };

  const getRiskLabel = () => {
    if (p < 0.1) return { label: "MINIMAL", color: "text-green-500" };
    if (p < Math.min(0.3, decisionThreshold)) return { label: "LOW", color: "text-lime-500" };
    if (p < decisionThreshold) return { label: "MEDIUM", color: "text-amber-500" };
    if (p < 0.7) return { label: "HIGH", color: "text-orange-500" };
    if (p < 0.9) return { label: "CRITICAL", color: "text-red-500" };
    return { label: "EXTREME", color: "text-red-700" };
  };

  const { label, color } = getRiskLabel();
  const trackColor = darkMode ? "#374151" : "#e5e7eb";
  const gaugeColor = getColor();

  return (
    <div className="flex flex-col items-center">
      <div style={{ width: size, height: size }} className="relative">
        <svg width={size} height={size} className="overflow-visible">
          {/* Background track */}
          <path
            d={describeArc(startAngle, startAngle + totalSweep)}
            fill="none"
            stroke={trackColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          {/* Active arc */}
          {p > 0 && (
            <path
              d={describeArc(startAngle, endAngle)}
              fill="none"
              stroke={gaugeColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              style={{ transition: "all 0.6s cubic-bezier(0.4, 0, 0.2, 1)" }}
            />
          )}
          {/* Needle dot at arc end */}
          {p > 0 && (
            <circle
              cx={arcX(endAngle)}
              cy={arcY(endAngle)}
              r={strokeWidth * 0.6}
              fill={gaugeColor}
              style={{ transition: "all 0.6s cubic-bezier(0.4, 0, 0.2, 1)" }}
            />
          )}
        </svg>

        {/* Center text */}
        <div
          className="absolute inset-0 flex flex-col items-center justify-center"
          style={{ paddingBottom: size * 0.1 }}
        >
          <span
            className="font-black font-mono leading-none"
            style={{
              fontSize: size * 0.15,
              color: gaugeColor,
              transition: "color 0.6s ease",
            }}
          >
            {pct.toFixed(1)}%
          </span>
          <span
            className={`font-bold tracking-widest ${color}`}
            style={{ fontSize: size * 0.09 }}
          >
            {label}
          </span>
        </div>
      </div>

      {/* Min/Max labels */}
      <div
        className={`flex justify-between text-xs font-mono ${darkMode ? "text-gray-500" : "text-gray-400"}`}
        style={{ width: size * 0.85 }}
      >
        <span>0%</span>
        <span>100%</span>
      </div>
    </div>
  );
};

export default RiskGauge;
