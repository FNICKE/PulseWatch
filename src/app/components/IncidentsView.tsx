import { useState, type FormEvent } from "react";
import { Copy, FileText } from "lucide-react";
import { formatDuration, hasRole } from "../../shared/engine";
import type { IncidentItem, IncidentStatus, WorkspaceMembership } from "../../shared/types";
import { api } from "../api";

interface IncidentsViewProps {
  workspace: WorkspaceMembership;
  incidents: IncidentItem[];
  onChanged: () => void;
  onNotify: (msg: string) => void;
}

export function IncidentsView({ workspace, incidents, onChanged, onNotify }: IncidentsViewProps) {
  const canEdit = hasRole(workspace.role, "engineer");
  const [selectedId, setSelectedId] = useState<number>(incidents[0]?.id ?? 0);
  const [status, setStatus] = useState<IncidentStatus>("monitoring");
  const [message, setMessage] = useState("");
  const [rootCause, setRootCause] = useState("");
  const [postmortem, setPostmortem] = useState<string | null>(null);

  const inc = incidents.find((i) => i.id === selectedId) ?? incidents[0];

  async function submitUpdate(e: FormEvent) {
    e.preventDefault();
    if (!inc) return;
    await api.addIncidentUpdate(workspace.slug, inc.id, {
      status,
      message,
      rootCause: rootCause.trim() || undefined,
    });
    setMessage("");
    onNotify(`Posted update to ${inc.code} (${status}).`);
    onChanged();
  }

  async function loadPostmortem() {
    if (!inc) return;
    const res = await api.getPostmortem(workspace.slug, inc.id);
    setPostmortem(res.markdown);
  }

  async function copyPostmortem() {
    if (!postmortem) return;
    await navigator.clipboard.writeText(postmortem).catch(() => {});
    onNotify("Post-mortem Markdown copied.");
  }

  return (
    <div className="stack">
      <div>
        <h1 className="page-title">Incident War Room</h1>
        <p className="muted" style={{ margin: "3px 0 0" }}>
          Track outage timelines, root-cause notes, MTTR, and export post-mortem reports.
        </p>
      </div>

      {incidents.length === 0 ? (
        <div className="card muted">No incidents recorded yet.</div>
      ) : (
        <div className="grid-2" style={{ alignItems: "start" }}>
          <div className="stack">
            {incidents.map((item) => (
              <button
                key={item.id}
                type="button"
                className="card card-button"
                style={{
                  borderColor: inc?.id === item.id ? "var(--accent)" : "var(--border)",
                  borderWidth: inc?.id === item.id ? 2 : 1,
                }}
                onClick={() => {
                  setSelectedId(item.id);
                  setPostmortem(null);
                  setRootCause(item.rootCause ?? "");
                }}
              >
                <div className="row-between">
                  <div className="row" style={{ gap: 6 }}>
                    <span className="pill pill-dark">{item.code}</span>
                    <span className={`pill ${item.status === "resolved" ? "pill-up" : "pill-down"}`}>
                      {item.status.toUpperCase()}
                    </span>
                  </div>
                  <span className="muted tabular" style={{ fontSize: 11.5 }}>{formatDuration(item.durationSec)}</span>
                </div>
                <div style={{ fontWeight: 700, marginTop: 6 }}>{item.title}</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {item.monitorName} · {item.updates.length} update(s)
                </div>
              </button>
            ))}
          </div>

          {inc && (
            <div className="card stack">
              <div className="row-between" style={{ alignItems: "flex-start" }}>
                <div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="pill pill-dark">{inc.code}</span>
                    <span className={`pill ${inc.status === "resolved" ? "pill-up" : "pill-soft"}`}>
                      {inc.status.toUpperCase()}
                    </span>
                  </div>
                  <h2 style={{ margin: "8px 0 2px", fontSize: 18, letterSpacing: "-0.02em" }}>{inc.title}</h2>
                  <div className="muted">Duration: <strong className="tabular">{formatDuration(inc.durationSec)}</strong> · {inc.monitorName}</div>
                </div>
                <button type="button" className="btn btn-sec btn-sm" onClick={loadPostmortem}>
                  <FileText size={14} /> Post-Mortem
                </button>
              </div>

              {inc.rootCause && (
                <div style={{ background: "var(--muted)", border: "1px solid var(--border)", borderRadius: 10, padding: 11, fontSize: 13 }}>
                  <strong>Root Cause:</strong> {inc.rootCause}
                </div>
              )}

              <div>
                <div className="muted" style={{ fontWeight: 700, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>
                  Timeline
                </div>
                {inc.updates.map((u) => (
                  <div key={u.id} className={`timeline-item ${u.status}`}>
                    <div className="row-between">
                      <strong style={{ fontSize: 12.5 }}>{u.status.toUpperCase()} · {u.authorName}</strong>
                      <span className="muted tabular" style={{ fontSize: 11 }}>
                        {new Date(u.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 2 }}>{u.message}</div>
                  </div>
                ))}
              </div>

              {canEdit && (
                <form className="stack" style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }} onSubmit={submitUpdate}>
                  <div className="row wrap">
                    <div className="field" style={{ width: 160 }}>
                      <label htmlFor="inc-status">New status</label>
                      <select id="inc-status" className="select" value={status} onChange={(e) => setStatus(e.target.value as IncidentStatus)}>
                        <option value="investigating">Investigating</option>
                        <option value="identified">Identified</option>
                        <option value="monitoring">Monitoring</option>
                        <option value="resolved">Resolved</option>
                      </select>
                    </div>
                    <div className="field" style={{ flex: 1, minWidth: 160 }}>
                      <label htmlFor="inc-root">Root cause (optional)</label>
                      <input id="inc-root" className="input" value={rootCause} onChange={(e) => setRootCause(e.target.value)} placeholder="Update root cause..." />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="inc-msg">Timeline message</label>
                    <input id="inc-msg" className="input" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Scaled DB pool and monitoring recovery..." required />
                  </div>
                  <button type="submit" className="btn btn-primary">Post Update</button>
                </form>
              )}

              {postmortem && (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row-between">
                    <strong style={{ fontSize: 13 }}>Generated Markdown Post-Mortem</strong>
                    <button type="button" className="btn btn-sec btn-sm" onClick={copyPostmortem}>
                      <Copy size={13} /> Copy
                    </button>
                  </div>
                  <pre>{postmortem}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
