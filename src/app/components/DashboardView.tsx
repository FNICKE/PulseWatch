import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Gauge,
  Play,
  RefreshCw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { formatDuration, hasRole } from "../../shared/engine";
import type { DashboardSummary, IncidentItem, MonitorItem, WorkspaceMembership } from "../../shared/types";
import { CheckVolumeBarChart, HealthDonutChart, LatencyAreaChart, MonitorLatencyBars, UptimeMiniBars } from "./Charts";
import { StatePill } from "./StatusBadge";

interface DashboardViewProps {
  workspace: WorkspaceMembership;
  summary: DashboardSummary;
  monitors: MonitorItem[];
  incidents: IncidentItem[];
  onRefresh: () => void;
  onRunCheck: (monitorId: number, simulate?: "fail" | "pass") => Promise<void>;
  onOpenIncidents: () => void;
  onOpenPublicStatus: () => void;
}

export function DashboardView({
  workspace,
  summary,
  monitors,
  incidents,
  onRefresh,
  onRunCheck,
  onOpenIncidents,
  onOpenPublicStatus,
}: DashboardViewProps) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const canOperate = hasRole(workspace.role, "engineer");
  const openIncidents = incidents.filter((i) => i.status !== "resolved");

  async function trigger(id: number, sim?: "fail" | "pass") {
    setBusyId(id);
    try {
      await onRunCheck(id, sim);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h1 className="page-title">{workspace.name} Analytics</h1>
          <div className="muted">
            Real-time edge health across <strong>{summary.totalMonitors}</strong> monitored endpoints
          </div>
        </div>
        <div className="row wrap">
          <button type="button" className="btn btn-sec btn-sm" onClick={onOpenPublicStatus}>
            <ExternalLink size={14} /> Public Status
          </button>
          <a className="btn btn-sec btn-sm" href={`/api/workspaces/${workspace.slug}/reports/sla.csv`}>
            <Download size={14} /> SLA CSV
          </a>
          <button type="button" className="btn btn-primary btn-sm" onClick={onRefresh} aria-label="Refresh dashboard">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="kpi-grid">
        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-lbl">30-Day Uptime</span>
            <div className="kpi-icon" style={{ background: "#dcfce7", color: "#15803d" }}><ShieldCheck size={17} /></div>
          </div>
          <div className="kpi-val tabular" style={{ color: summary.uptime30d >= 99.5 ? "var(--green)" : "var(--amber)" }}>
            {summary.uptime30d}%
          </div>
          <div className="kpi-bar">
            <div className="kpi-bar-fill" style={{ width: `${Math.min(100, summary.uptime30d)}%`, background: "#16a34a" }} />
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-lbl">Active Incidents</span>
            <div className="kpi-icon" style={{ background: summary.activeIncidents > 0 ? "#fee2e2" : "#dcfce7", color: summary.activeIncidents > 0 ? "#b91c1c" : "#15803d" }}>
              <AlertTriangle size={17} />
            </div>
          </div>
          <div className="kpi-val tabular" style={{ color: summary.activeIncidents > 0 ? "var(--red)" : "var(--green)" }}>
            {summary.activeIncidents}
          </div>
          <div className="muted" style={{ fontSize: 11.5 }}>
            {summary.downMonitors} down · {summary.softFailMonitors} retrying
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-lbl">Global p95 Latency</span>
            <div className="kpi-icon" style={{ background: "#e0e7ff", color: "#4f46e5" }}><Gauge size={17} /></div>
          </div>
          <div className="kpi-val tabular">
            {summary.p95LatencyMs} <span style={{ fontSize: 14, fontWeight: 600, color: "var(--soft)" }}>ms</span>
          </div>
          <div className="muted" style={{ fontSize: 11.5 }}>Measured from Cloudflare edge</div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-lbl">Mean Time to Resolve</span>
            <div className="kpi-icon" style={{ background: "#ccfbf1", color: "#0f766e" }}><Clock size={17} /></div>
          </div>
          <div className="kpi-val tabular">{summary.mttrSec > 0 ? formatDuration(summary.mttrSec) : "—"}</div>
          <div className="muted" style={{ fontSize: 11.5 }}>Target SLA: &lt; 15m 00s</div>
        </div>
      </div>

      {/* Active Incident Banner */}
      {openIncidents.length > 0 && (
        <button
          type="button"
          className="card card-button row-between"
          style={{ background: "linear-gradient(90deg, #fef2f2, #ffffff)", borderColor: "#fecaca" }}
          onClick={onOpenIncidents}
        >
          <div>
            <div className="row" style={{ gap: 8 }}>
              <span className="down-dot" aria-hidden="true" />
              <strong style={{ color: "#991b1b", fontSize: 14 }}>
                {openIncidents[0].code} — {openIncidents[0].title}
              </strong>
            </div>
            <div style={{ fontSize: 12.5, color: "#991b1b", marginTop: 2 }}>
              Click to open Incident War Room timeline, root cause &amp; post-mortem export
            </div>
          </div>
          <span className="pill pill-down">{openIncidents[0].status.toUpperCase()}</span>
        </button>
      )}

      {/* Primary Charts Row: Area Latency Chart + Health Donut */}
      <div className="analytics-grid-main">
        <div className="card stack" style={{ gap: 10 }}>
          <div className="row-between">
            <div>
              <h2 className="card-title">Response Time Trend (30 Days)</h2>
              <div className="card-sub">Hover any day to inspect Avg &amp; p95 latency in ms</div>
            </div>
            <span className="pill pill-slate"><Activity size={12} /> Edge telemetry</span>
          </div>
          <LatencyAreaChart monitors={monitors} />
        </div>

        <div className="card stack" style={{ gap: 8 }}>
          <div>
            <h2 className="card-title">Monitor Health</h2>
            <div className="card-sub">Live status distribution across endpoints</div>
          </div>
          <HealthDonutChart monitors={monitors} />
        </div>
      </div>

      {/* Secondary Charts Row: 21-Day Check Volume Bars + Latency Comparison Bars */}
      <div className="analytics-grid-sub">
        <div className="card stack" style={{ gap: 10 }}>
          <div>
            <h2 className="card-title">Daily Check Volume &amp; Failures (21 Days)</h2>
            <div className="card-sub">Red caps mark days with failed edge checks</div>
          </div>
          <CheckVolumeBarChart monitors={monitors} />
        </div>

        <div className="card stack" style={{ gap: 12 }}>
          <div>
            <h2 className="card-title">p95 Latency by Monitor</h2>
            <div className="card-sub">Slowest endpoints ranked at the top</div>
          </div>
          <MonitorLatencyBars monitors={monitors} />
        </div>
      </div>

      {/* Monitors Live Table with 45-Day Uptime Bars & Quick Controls */}
      <div className="card table-wrap" style={{ padding: 0 }}>
        <div className="row-between" style={{ padding: "16px 20px 10px" }}>
          <div>
            <h2 className="card-title">Endpoints &amp; Uptime History</h2>
            <div className="card-sub">Last 45 days inline · hover bars for daily metrics</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Monitor</th>
              <th>Status</th>
              <th>45-Day Uptime Bars</th>
              <th>90d %</th>
              <th>Latency</th>
              {canOperate && <th>Controls</th>}
            </tr>
          </thead>
          <tbody>
            {monitors.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{m.name}</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    <code>{m.url}</code>
                  </div>
                </td>
                <td><StatePill state={m.state} /></td>
                <td><UptimeMiniBars rollups={m.rollups} /></td>
                <td className="tabular" style={{ fontWeight: 700, color: m.uptime90d >= 99.5 ? "var(--green)" : "var(--amber)" }}>
                  {m.uptime90d}%
                </td>
                <td className="tabular" style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
                  <strong>{m.lastLatencyMs ?? "—"}</strong> ms
                  <div className="muted" style={{ fontSize: 10.5 }}>p95 {m.p95LatencyMs}</div>
                </td>
                {canOperate && (
                  <td>
                    <div className="row wrap" style={{ gap: 5 }}>
                      <button type="button" className="btn btn-sec btn-sm" disabled={busyId === m.id} onClick={() => trigger(m.id)} title="Run real check">
                        <Play size={12} /> Check
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" disabled={busyId === m.id} onClick={() => trigger(m.id, "fail")} title="Simulate anti-flap failure">
                        <Zap size={12} /> Fail
                      </button>
                      <button type="button" className="btn btn-sec btn-sm" disabled={busyId === m.id} onClick={() => trigger(m.id, "pass")} title="Simulate recovery pass">
                        <CheckCircle2 size={12} /> Pass
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
