import { Download, ShieldCheck, TrendingUp } from "lucide-react";
import type { MonitorItem, WorkspaceMembership } from "../../shared/types";
import { LatencyAreaChart, MonitorLatencyBars } from "./Charts";

interface AnalyticsViewProps {
  workspace: WorkspaceMembership;
  monitors: MonitorItem[];
}

const SLA_TARGET = 99.9; // 43.2 min/month error budget
const MONTHLY_BUDGET_MIN = 43.2;

export function AnalyticsView({ workspace, monitors }: AnalyticsViewProps) {
  const avg30 =
    monitors.length > 0
      ? Math.round((monitors.reduce((s, m) => s + m.uptime30d, 0) / monitors.length) * 100) / 100
      : 100;
  const avg90 =
    monitors.length > 0
      ? Math.round((monitors.reduce((s, m) => s + m.uptime90d, 0) / monitors.length) * 100) / 100
      : 100;

  const consumedPct = Math.min(100, Math.max(0, Math.round(((100 - avg30) / (100 - SLA_TARGET)) * 100)));
  const remainingMin = Math.max(0, Math.round(((100 - consumedPct) / 100) * MONTHLY_BUDGET_MIN * 10) / 10);

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h1 className="page-title">Analytics &amp; SLA Reports</h1>
          <div className="muted">99.9% monthly error budgets, latency percentiles &amp; uptime rankings</div>
        </div>
        <a className="btn btn-primary btn-sm" href={`/api/workspaces/${workspace.slug}/reports/sla.csv`}>
          <Download size={14} /> Export Full SLA CSV
        </a>
      </div>

      <div className="kpi-grid">
        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-lbl">SLA Target</span>
            <div className="kpi-icon" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
              <ShieldCheck size={17} />
            </div>
          </div>
          <div className="kpi-val tabular">{SLA_TARGET}%</div>
          <div className="muted" style={{ fontSize: "0.72rem" }}>43.2 min downtime / 30d</div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-lbl">30d Reliability</span>
            <div className="kpi-icon" style={{ background: "var(--green-bg)", color: "var(--green)" }}>
              <TrendingUp size={17} />
            </div>
          </div>
          <div className="kpi-val tabular" style={{ color: avg30 >= SLA_TARGET ? "var(--green)" : "var(--amber)" }}>
            {avg30}%
          </div>
          <div className="muted" style={{ fontSize: "0.72rem" }}>90d average: {avg90}%</div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-lbl">Budget Used</div>
          <div className="kpi-val tabular" style={{ color: consumedPct >= 80 ? "var(--red)" : "var(--ink)" }}>
            {consumedPct}%
          </div>
          <div className="kpi-bar">
            <div
              className="kpi-bar-fill"
              style={{ width: `${consumedPct}%`, background: consumedPct >= 80 ? "var(--chart-bad)" : "var(--chart-1)" }}
            />
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-lbl">Budget Remaining</div>
          <div className="kpi-val tabular" style={{ color: remainingMin > 10 ? "var(--green)" : "var(--red)" }}>
            {remainingMin}m
          </div>
          <div className="muted" style={{ fontSize: "0.72rem" }}>Before SLA breach</div>
        </div>
      </div>

      <div className="analytics-grid-main">
        <div className="card stack" style={{ gap: "0.625rem" }}>
          <div>
            <h2 className="card-title">30-Day Avg &amp; p95 Latency</h2>
            <div className="card-sub">Aggregated across all workspace monitors</div>
          </div>
          <LatencyAreaChart monitors={monitors} />
        </div>

        <div className="card stack" style={{ gap: "0.625rem" }}>
          <div>
            <h2 className="card-title">Slowest Endpoints (p95)</h2>
            <div className="card-sub">Ranked highest latency first</div>
          </div>
          <MonitorLatencyBars monitors={monitors} />
        </div>
      </div>

      <div className="card table-wrap" style={{ padding: 0 }}>
        <div style={{ padding: "1rem 1.25rem 0.5rem" }}>
          <h2 className="card-title">SLA &amp; Percentile Breakdown</h2>
        </div>
        <table>
          <thead>
            <tr>
              <th>Monitor</th>
              <th>30d Uptime</th>
              <th>90d Uptime</th>
              <th>p50</th>
              <th>p95</th>
              <th>p99</th>
              <th>SLA Status</th>
            </tr>
          </thead>
          <tbody>
            {monitors
              .slice()
              .sort((a, b) => a.uptime30d - b.uptime30d)
              .map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    <div className="muted" style={{ fontSize: "0.72rem" }}><code>{m.url}</code></div>
                  </td>
                  <td className="tabular"><strong>{m.uptime30d}%</strong></td>
                  <td className="tabular">{m.uptime90d}%</td>
                  <td className="tabular" style={{ fontFamily: "var(--font-mono)" }}>{m.p50LatencyMs} ms</td>
                  <td className="tabular" style={{ fontFamily: "var(--font-mono)" }}><strong>{m.p95LatencyMs} ms</strong></td>
                  <td className="tabular" style={{ fontFamily: "var(--font-mono)" }}>{m.p99LatencyMs} ms</td>
                  <td>
                    <span className={`pill ${m.uptime30d >= SLA_TARGET ? "pill-up" : "pill-down"}`}>
                      {m.uptime30d >= SLA_TARGET ? "Meeting SLA" : "At Risk"}
                    </span>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
