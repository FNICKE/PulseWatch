import { useState } from "react";
import type { DailyRollup, MonitorItem } from "../../shared/types";

interface TooltipState {
  title: string;
  lines: string[];
}

export function LatencyAreaChart({ monitors }: { monitors: MonitorItem[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const dayMap = new Map<string, { avgSum: number; p95Sum: number; count: number }>();
  for (const m of monitors) {
    for (const r of m.rollups.slice(-30)) {
      const cur = dayMap.get(r.day) ?? { avgSum: 0, p95Sum: 0, count: 0 };
      cur.avgSum += r.avgLatencyMs;
      cur.p95Sum += r.p95LatencyMs;
      cur.count += 1;
      dayMap.set(r.day, cur);
    }
  }
  const series = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([day, v]) => ({
      day,
      label: day.slice(5),
      avg: Math.round(v.avgSum / Math.max(1, v.count)),
      p95: Math.round(v.p95Sum / Math.max(1, v.count)),
    }));

  if (series.length < 2) {
    return <div className="muted" style={{ padding: 28, textAlign: "center" }}>Not enough check history yet.</div>;
  }

  const W = 680;
  const H = 220;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const maxVal = Math.max(100, ...series.map((s) => s.p95)) * 1.15;

  const xOf = (i: number) => padL + (i / (series.length - 1)) * innerW;
  const yOf = (v: number) => padT + innerH - (v / maxVal) * innerH;

  const p95Line = series.map((s, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(s.p95).toFixed(1)}`).join(" ");
  const p95Area = `${p95Line} L${xOf(series.length - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${padL},${(padT + innerH).toFixed(1)} Z`;
  const avgLine = series.map((s, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(s.avg).toFixed(1)}`).join(" ");
  const avgArea = `${avgLine} L${xOf(series.length - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${padL},${(padT + innerH).toFixed(1)} Z`;

  const yTicks = [0, 0.33, 0.66, 1].map((t) => Math.round(t * maxVal));
  const hovered = hoverIdx !== null ? series[hoverIdx] : null;

  return (
    <div className="chart-wrap">
      <div className="chart-legend">
        <span><i style={{ background: "var(--chart-1)" }} /> p95 Latency</span>
        <span><i style={{ background: "var(--chart-2)" }} /> Avg Latency</span>
      </div>
      <div style={{ position: "relative" }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="30-day response time area chart">
          <defs>
            <linearGradient id="grad-p95" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: "var(--chart-1)", stopOpacity: 0.32 }} />
              <stop offset="100%" style={{ stopColor: "var(--chart-1)", stopOpacity: 0.01 }} />
            </linearGradient>
            <linearGradient id="grad-avg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: "var(--chart-2)", stopOpacity: 0.24 }} />
              <stop offset="100%" style={{ stopColor: "var(--chart-2)", stopOpacity: 0.01 }} />
            </linearGradient>
          </defs>

          {yTicks.map((tv) => (
            <g key={tv}>
              <line x1={padL} x2={W - padR} y1={yOf(tv)} y2={yOf(tv)} style={{ stroke: "var(--chart-grid)" }} strokeDasharray="3 4" />
              <text x={padL - 8} y={yOf(tv) + 4} textAnchor="end" fontSize="10.5" style={{ fill: "var(--chart-text)" }} fontFamily="var(--font-mono)">
                {tv}ms
              </text>
            </g>
          ))}

          <path d={p95Area} fill="url(#grad-p95)" />
          <path d={p95Line} fill="none" style={{ stroke: "var(--chart-1)" }} strokeWidth="2.5" strokeLinejoin="round" />
          <path d={avgArea} fill="url(#grad-avg)" />
          <path d={avgLine} fill="none" style={{ stroke: "var(--chart-2)" }} strokeWidth="2.2" strokeLinejoin="round" />

          {series.map((s, i) =>
            i % 6 === 0 || i === series.length - 1 ? (
              <text key={s.day} x={xOf(i)} y={H - 8} textAnchor="middle" fontSize="10" style={{ fill: "var(--chart-text)" }} fontFamily="var(--font-mono)">
                {s.label}
              </text>
            ) : null,
          )}

          {hoverIdx !== null && hovered && (
            <g>
              <line x1={xOf(hoverIdx)} x2={xOf(hoverIdx)} y1={padT} y2={padT + innerH} style={{ stroke: "var(--chart-text)" }} strokeDasharray="3 3" />
              <circle cx={xOf(hoverIdx)} cy={yOf(hovered.p95)} r="5" style={{ fill: "var(--chart-1)", stroke: "var(--surface)" }} strokeWidth="2" />
              <circle cx={xOf(hoverIdx)} cy={yOf(hovered.avg)} r="5" style={{ fill: "var(--chart-2)", stroke: "var(--surface)" }} strokeWidth="2" />
            </g>
          )}

          {series.map((s, i) => {
            const bw = innerW / series.length;
            return (
              <rect
                key={`hit-${s.day}`}
                x={xOf(i) - bw / 2}
                y={padT}
                width={bw}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            );
          })}
        </svg>

        {hovered && hoverIdx !== null && (
          <div className="chart-tooltip" style={{ left: `${Math.min(82, Math.max(12, (xOf(hoverIdx) / W) * 100))}%` }}>
            <div className="tt-date">{hovered.day}</div>
            <div className="tt-row"><i style={{ background: "var(--chart-1)" }} /> p95: <strong>{hovered.p95} ms</strong></div>
            <div className="tt-row"><i style={{ background: "var(--chart-2)" }} /> Avg: <strong>{hovered.avg} ms</strong></div>
          </div>
        )}
      </div>
    </div>
  );
}

export function HealthDonutChart({ monitors }: { monitors: MonitorItem[] }) {
  const counts = {
    UP: monitors.filter((m) => m.state === "UP").length,
    SOFT_FAIL: monitors.filter((m) => m.state === "SOFT_FAIL").length,
    DOWN: monitors.filter((m) => m.state === "DOWN").length,
    MAINTENANCE: monitors.filter((m) => m.state === "MAINTENANCE" || m.state === "PAUSED").length,
  };
  const total = Math.max(1, monitors.length);
  const segs = [
    { key: "UP", label: "Operational", count: counts.UP, color: "var(--chart-ok)" },
    { key: "SOFT_FAIL", label: "Retrying (1/2)", count: counts.SOFT_FAIL, color: "var(--chart-deg)" },
    { key: "DOWN", label: "Confirmed Down", count: counts.DOWN, color: "var(--chart-bad)" },
    { key: "MAINTENANCE", label: "Maint / Paused", count: counts.MAINTENANCE, color: "var(--chart-maint)" },
  ];

  const r = 54;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="donut-layout">
      <svg viewBox="0 0 144 144" className="donut-svg" role="img" aria-label="Monitor health distribution chart">
        <circle cx="72" cy="72" r={r} fill="none" style={{ stroke: "var(--track)" }} strokeWidth="18" />
        {segs
          .filter((s) => s.count > 0)
          .map((s) => {
            const len = (s.count / total) * circ;
            const el = (
              <circle
                key={s.key}
                cx="72"
                cy="72"
                r={r}
                fill="none"
                style={{ stroke: s.color }}
                strokeWidth="18"
                strokeDasharray={`${len} ${circ - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 72 72)"
              />
            );
            offset += len;
            return el;
          })}
        <text x="72" y="68" textAnchor="middle" fontSize="24" fontWeight="900" style={{ fill: "var(--ink)" }}>
          {monitors.length}
        </text>
        <text x="72" y="86" textAnchor="middle" fontSize="10" fontWeight="700" style={{ fill: "var(--soft)" }}>
          MONITORS
        </text>
      </svg>

      <div className="donut-legend">
        {segs.map((s) => (
          <div key={s.key} className="donut-row">
            <span className="row" style={{ gap: 8 }}>
              <span className="dot" style={{ background: s.color }} />
              <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-2)" }}>{s.label}</span>
            </span>
            <strong className="tabular" style={{ fontSize: 13 }}>{s.count}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CheckVolumeBarChart({ monitors }: { monitors: MonitorItem[] }) {
  const [tip, setTip] = useState<TooltipState | null>(null);

  const dayMap = new Map<string, { up: number; down: number }>();
  for (const m of monitors) {
    for (const r of m.rollups.slice(-21)) {
      const cur = dayMap.get(r.day) ?? { up: 0, down: 0 };
      cur.up += r.upChecks;
      cur.down += Math.max(0, r.totalChecks - r.upChecks);
      dayMap.set(r.day, cur);
    }
  }
  const bars = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-21)
    .map(([day, v]) => ({ day, label: day.slice(8), up: v.up, down: v.down, total: v.up + v.down }));

  const maxTotal = Math.max(1, ...bars.map((b) => b.total));

  return (
    <div style={{ position: "relative" }}>
      <div className="chart-legend" style={{ marginBottom: 10 }}>
        <span><i style={{ background: "var(--chart-1)" }} /> Healthy Checks</span>
        <span><i style={{ background: "var(--chart-bad)" }} /> Failed Checks</span>
      </div>
      <div className="vbar-chart" role="img" aria-label="21-day check volume bar chart">
        {bars.map((b) => {
          const totalH = (b.total / maxTotal) * 100;
          const failH = b.down > 0 ? Math.max(10, (b.down / b.total) * 100) : 0;
          return (
            <div
              key={b.day}
              className="vbar-col"
              onMouseEnter={() =>
                setTip({
                  title: b.day,
                  lines: [`Healthy: ${b.up.toLocaleString()}`, `Failed: ${b.down.toLocaleString()}`],
                })
              }
              onMouseLeave={() => setTip(null)}
            >
              <div className="vbar-track">
                <div className="vbar-fill" style={{ height: `${Math.max(8, totalH)}%` }}>
                  {failH > 0 && <div className="vbar-fail" style={{ height: `${Math.min(100, failH)}%` }} />}
                </div>
              </div>
              <span className="vbar-lbl tabular">{b.label}</span>
            </div>
          );
        })}
      </div>
      {tip && (
        <div className="chart-tooltip" style={{ right: 8, left: "auto", transform: "none", top: 24 }}>
          <div className="tt-date">{tip.title}</div>
          {tip.lines.map((l) => (
            <div key={l} className="tt-row">{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MonitorLatencyBars({ monitors }: { monitors: MonitorItem[] }) {
  const sorted = monitors.slice().sort((a, b) => b.p95LatencyMs - a.p95LatencyMs);
  const maxMs = Math.max(100, ...sorted.map((m) => m.p95LatencyMs));

  return (
    <div className="stack" style={{ gap: 11 }}>
      {sorted.map((m) => {
        const pct = Math.min(100, Math.round((m.p95LatencyMs / maxMs) * 100));
        const color =
          m.state === "DOWN" ? "var(--chart-bad)" : m.p95LatencyMs > 300 ? "var(--chart-deg)" : "var(--chart-1)";
        return (
          <div key={m.id}>
            <div className="row-between" style={{ fontSize: 12.5, marginBottom: 4 }}>
              <span style={{ fontWeight: 700, color: "var(--ink)" }}>{m.name}</span>
              <span className="tabular muted" style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
                {m.p95LatencyMs} ms
              </span>
            </div>
            <div className="hbar-track">
              <div className="hbar-fill" style={{ width: `${Math.max(4, pct)}%`, background: color }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function UptimeMiniBars({ rollups }: { rollups: DailyRollup[] }) {
  const last45 = rollups.slice(-45);
  return (
    <div className="mini-uptime-bars" aria-label="45-day uptime history">
      {last45.map((r) => (
        <span
          key={r.day}
          className={`uptime-bar ${r.uptimePct < 99 ? "down" : r.uptimePct < 100 ? "deg" : ""}`}
          title={`${r.day}: ${r.uptimePct}% uptime · p95 ${r.p95LatencyMs}ms`}
        />
      ))}
    </div>
  );
}
