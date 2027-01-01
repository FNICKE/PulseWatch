import { useState, type FormEvent } from "react";
import { CalendarClock, CheckCircle2, Wrench } from "lucide-react";
import { hasRole } from "../../shared/engine";
import type { MonitorItem, WorkspaceMembership } from "../../shared/types";
import { api } from "../api";
import { StatePill } from "./StatusBadge";

interface MaintenanceViewProps {
  workspace: WorkspaceMembership;
  monitors: MonitorItem[];
  onChanged: () => void;
  onNotify: (msg: string) => void;
}

export function MaintenanceView({ workspace, monitors, onChanged, onNotify }: MaintenanceViewProps) {
  const canEdit = hasRole(workspace.role, "engineer");
  const [monitorId, setMonitorId] = useState<number>(monitors[0]?.id ?? 0);
  const [minutes, setMinutes] = useState<number>(30);
  const [note, setNote] = useState("Planned deployment / DB upgrade");
  const [busy, setBusy] = useState(false);

  const activeMaint = monitors.filter((m) => m.state === "MAINTENANCE");

  async function startMaintenance(e: FormEvent) {
    e.preventDefault();
    if (!monitorId) return;
    setBusy(true);
    try {
      await api.updateMonitor(workspace.slug, monitorId, {
        maintenanceMinutes: minutes,
        maintenanceNote: note.trim() || "Scheduled maintenance",
      });
      onNotify(`Maintenance window started (${minutes}m). Alerts suppressed.`);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function endMaintenance(m: MonitorItem) {
    await api.updateMonitor(workspace.slug, m.id, { maintenanceMinutes: null });
    onNotify(`Maintenance ended for ${m.name}. Monitoring resumed.`);
    onChanged();
  }

  return (
    <div className="stack">
      <div>
        <h1 className="page-title">Maintenance Windows</h1>
        <div className="muted">Suppress alerts and pause incident paging during planned deploys or upgrades.</div>
      </div>

      {canEdit && (
        <form className="card stack" onSubmit={startMaintenance}>
          <div className="row" style={{ gap: "0.5rem" }}>
            <Wrench size={16} color="var(--accent)" />
            <h2 className="card-title">Schedule / Start Maintenance</h2>
          </div>
          <div className="row wrap" style={{ alignItems: "end" }}>
            <div className="field" style={{ flex: 1, minWidth: "11rem" }}>
              <label htmlFor="maint-mon">Monitor</label>
              <select
                id="maint-mon"
                className="select"
                value={monitorId}
                onChange={(e) => setMonitorId(Number(e.target.value))}
              >
                {monitors.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            <div className="field" style={{ width: "8.5rem" }}>
              <label htmlFor="maint-dur">Duration</label>
              <select id="maint-dur" className="select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                <option value={60}>1 hour</option>
                <option value={120}>2 hours</option>
                <option value={240}>4 hours</option>
              </select>
            </div>
            <div className="field" style={{ flex: 2, minWidth: "14rem" }}>
              <label htmlFor="maint-note">Reason / note (shown on Status Page)</label>
              <input id="maint-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <CalendarClock size={15} /> Start Window
            </button>
          </div>
        </form>
      )}

      <div className="card stack">
        <h2 className="card-title">Active Maintenance ({activeMaint.length})</h2>
        {activeMaint.length === 0 ? (
          <div className="muted">No monitors are currently in maintenance. All active checks are running normally.</div>
        ) : (
          activeMaint.map((m) => {
            const minsLeft = m.maintenanceUntil
              ? Math.max(0, Math.ceil((m.maintenanceUntil - Date.now()) / 60_000))
              : 0;
            return (
              <div
                key={m.id}
                className="row-between"
                style={{
                  padding: "0.875rem",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--muted)",
                  border: "0.0625rem solid var(--border-subtle)",
                }}
              >
                <div>
                  <div className="row wrap" style={{ gap: "0.5rem" }}>
                    <strong>{m.name}</strong>
                    <StatePill state={m.state} />
                    <span className="pill pill-slate tabular">{minsLeft}m left</span>
                  </div>
                  <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.2rem" }}>
                    {m.maintenanceNote || "Scheduled maintenance"}
                  </div>
                </div>
                {canEdit && (
                  <button type="button" className="btn btn-sec btn-sm" onClick={() => endMaintenance(m)}>
                    <CheckCircle2 size={14} /> End Early
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="card stack">
        <h2 className="card-title">CI/CD Automation Tip</h2>
        <div className="muted">Trigger maintenance automatically right inside GitHub Actions before deploying:</div>
        <pre>{`curl -X POST https://your-worker.workers.dev/api/v1/monitors/1/maintenance \\
  -H "Authorization: Bearer pw_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"minutes":15,"note":"Deploy v2.19"}'`}</pre>
      </div>
    </div>
  );
}
