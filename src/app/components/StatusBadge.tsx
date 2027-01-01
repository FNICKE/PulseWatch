import type { DailyRollup, MonitorState } from "../../shared/types";

export function StatePill({ state }: { state: MonitorState }) {
  const cls =
    state === "UP"
      ? "pill-up"
      : state === "SOFT_FAIL"
        ? "pill-soft"
        : state === "DOWN"
          ? "pill-down"
          : state === "MAINTENANCE"
            ? "pill-maint"
            : "pill-slate";
  const label = state === "SOFT_FAIL" ? "RETRY 1/2" : state;
  return (
    <span className={`pill ${cls}`}>
      {state === "UP" && <span className="live-dot" aria-hidden="true" />}
      {state === "DOWN" && <span className="down-dot" aria-hidden="true" />}
      {label}
    </span>
  );
}

export function UptimeBars({ rollups }: { rollups: DailyRollup[] }) {
  const padded = rollups.slice(-90);
  return (
    <div className="uptime-bars" role="img" aria-label="90-day daily uptime history bar chart">
      {padded.map((r) => {
        const cls = r.uptimePct < 99 ? "down" : r.uptimePct < 100 ? "deg" : "";
        return (
          <span
            key={r.day}
            className={`uptime-bar ${cls}`}
            title={`${r.day}: ${r.uptimePct}% uptime · p95 ${r.p95LatencyMs}ms (${r.upChecks}/${r.totalChecks} checks)`}
          />
        );
      })}
    </div>
  );
}

export function LatencySparkline({ values, color = "#0f766e" }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const width = 160;
  const height = 34;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(1, max - min);
  const pts = values
    .slice()
    .reverse()
    .map((v, idx, arr) => {
      const x = (idx / (arr.length - 1)) * width;
      const y = height - 4 - ((v - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div className="sparkline-box">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Recent latency trend">
        <polyline fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" points={pts} />
      </svg>
    </div>
  );
}
