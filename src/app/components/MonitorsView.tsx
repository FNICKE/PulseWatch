import { useState, type FormEvent } from "react";
import { Pause, Play, Plus, Trash2, Wrench } from "lucide-react";
import { hasRole } from "../../shared/engine";
import type { MonitorItem, WorkspaceMembership } from "../../shared/types";
import { api, ApiError } from "../api";
import { StatePill } from "./StatusBadge";

interface MonitorsViewProps {
  workspace: WorkspaceMembership;
  monitors: MonitorItem[];
  onChanged: () => void;
  onNotify: (msg: string) => void;
}

export function MonitorsView({ workspace, monitors, onChanged, onNotify }: MonitorsViewProps) {
  const canEdit = hasRole(workspace.role, "engineer");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState<"GET" | "HEAD" | "POST">("GET");
  const [intervalSec, setIntervalSec] = useState(60);
  const [expectedStatus, setExpectedStatus] = useState(200);
  const [keyword, setKeyword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.createMonitor(workspace.slug, {
        name,
        url,
        method,
        intervalSec,
        expectedStatus,
        keyword: keyword.trim() || undefined,
      });
      setName("");
      setUrl("");
      setKeyword("");
      onNotify("Monitor created with SSRF guard enabled.");
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create monitor.");
    } finally {
      setBusy(false);
    }
  }

  async function togglePause(m: MonitorItem) {
    await api.updateMonitor(workspace.slug, m.id, { isPaused: !m.isPaused });
    onNotify(m.isPaused ? `${m.name} resumed.` : `${m.name} paused.`);
    onChanged();
  }

  async function toggleMaintenance(m: MonitorItem) {
    const turningOn = m.state !== "MAINTENANCE";
    await api.updateMonitor(workspace.slug, m.id, {
      maintenanceMinutes: turningOn ? 30 : null,
      maintenanceNote: "Manual 30m maintenance window",
    });
    onNotify(turningOn ? `${m.name} placed in 30m maintenance.` : `Maintenance ended for ${m.name}.`);
    onChanged();
  }

  async function remove(m: MonitorItem) {
    await api.deleteMonitor(workspace.slug, m.id);
    onNotify(`Deleted monitor "${m.name}".`);
    onChanged();
  }

  return (
    <div className="stack">
      <div>
        <h1 className="page-title">Monitors &amp; Check Rules</h1>
        <p className="muted" style={{ margin: "3px 0 0" }}>
          SSRF-protected HTTP checks with status assertions, keyword verification, and maintenance windows.
        </p>
      </div>

      {canEdit && (
        <form className="card stack" onSubmit={handleCreate}>
          <strong style={{ fontSize: 14 }}>Add New Monitor</strong>
          <div className="row wrap" style={{ alignItems: "end" }}>
            <div className="field" style={{ flex: 1, minWidth: 160 }}>
              <label htmlFor="mon-name">Name</label>
              <input id="mon-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Checkout API" required />
            </div>
            <div className="field" style={{ flex: 2, minWidth: 220 }}>
              <label htmlFor="mon-url">Target URL (blocks localhost/private IPs)</label>
              <input id="mon-url" className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/health" required />
            </div>
            <div className="field" style={{ width: 96 }}>
              <label htmlFor="mon-method">Method</label>
              <select id="mon-method" className="select" value={method} onChange={(e) => setMethod(e.target.value as "GET" | "HEAD" | "POST")}>
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
                <option value="POST">POST</option>
              </select>
            </div>
            <div className="field" style={{ width: 108 }}>
              <label htmlFor="mon-interval">Interval (s)</label>
              <input id="mon-interval" className="input" type="number" min={60} max={3600} value={intervalSec} onChange={(e) => setIntervalSec(Number(e.target.value))} />
            </div>
            <div className="field" style={{ width: 96 }}>
              <label htmlFor="mon-status">Status</label>
              <input id="mon-status" className="input" type="number" min={100} max={599} value={expectedStatus} onChange={(e) => setExpectedStatus(Number(e.target.value))} />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 140 }}>
              <label htmlFor="mon-keyword">Keyword (opt)</label>
              <input id="mon-keyword" className="input" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder='"ok":true' />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Plus size={15} /> Create
            </button>
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
        </form>
      )}

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr>
              <th>Monitor</th>
              <th>Rule</th>
              <th>Interval</th>
              <th>Last Check</th>
              <th>Status</th>
              {canEdit && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {monitors.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{m.name}</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}><code>{m.url}</code></div>
                </td>
                <td>
                  <span className="pill pill-slate">{m.method}</span> HTTP {m.expectedStatus}
                  {m.keyword ? <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>contains <code>{m.keyword}</code></div> : null}
                </td>
                <td className="tabular">{m.intervalSec}s</td>
                <td className="tabular">
                  {m.lastLatencyMs ?? "—"} ms
                  <div className="muted" style={{ fontSize: 11 }}>{m.lastStatusCode ?? "—"}</div>
                </td>
                <td><StatePill state={m.state} /></td>
                {canEdit && (
                  <td>
                    <div className="row wrap" style={{ gap: 5 }}>
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => togglePause(m)}>
                        {m.isPaused ? <Play size={12} /> : <Pause size={12} />}
                        {m.isPaused ? "Resume" : "Pause"}
                      </button>
                      <button type="button" className="btn btn-sec btn-sm" onClick={() => toggleMaintenance(m)}>
                        <Wrench size={12} /> {m.state === "MAINTENANCE" ? "End" : "30m Maint"}
                      </button>
                      <button type="button" className="btn btn-danger btn-sm" aria-label={`Delete ${m.name}`} onClick={() => remove(m)}>
                        <Trash2 size={12} />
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
