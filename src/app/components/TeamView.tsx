import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { hasRole } from "../../shared/engine";
import type { ApiKeyItem, AuditLogItem, WorkspaceMemberItem, WorkspaceMembership, WorkspaceRole } from "../../shared/types";
import { api } from "../api";

interface TeamViewProps {
  workspace: WorkspaceMembership;
  onNotify: (msg: string) => void;
}

export function TeamView({ workspace, onNotify }: TeamViewProps) {
  const canManage = hasRole(workspace.role, "admin");
  const [members, setMembers] = useState<WorkspaceMemberItem[]>([]);
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [keyName, setKeyName] = useState("");
  const [freshKey, setFreshKey] = useState<string | null>(null);

  async function load() {
    const [mRes, lRes] = await Promise.all([api.members(workspace.slug), api.auditLogs(workspace.slug)]);
    setMembers(mRes.members);
    setLogs(lRes.logs);
    if (canManage) {
      const kRes = await api.apiKeys(workspace.slug);
      setKeys(kRes.keys);
    }
  }

  useEffect(() => {
    void load();
  }, [workspace.slug, canManage]);

  async function changeRole(id: number, role: WorkspaceRole) {
    await api.updateMemberRole(workspace.slug, id, role);
    onNotify(`Updated member role to ${role}.`);
    await load();
  }

  async function createKey(e: FormEvent) {
    e.preventDefault();
    const res = await api.createApiKey(workspace.slug, keyName);
    setFreshKey(res.rawKey);
    setKeyName("");
    onNotify("Scoped CI/CD API key generated.");
    await load();
  }

  async function revokeKey(id: number) {
    await api.revokeApiKey(workspace.slug, id);
    onNotify("API key revoked.");
    await load();
  }

  return (
    <div className="stack">
      <div>
        <h1 className="page-title">Team, RBAC &amp; API Keys</h1>
        <p className="muted" style={{ margin: "3px 0 0" }}>
          Multi-tenant role hierarchy (Owner / Admin / Engineer / Viewer), CI/CD API keys, and audit logs.
        </p>
      </div>

      <div className="grid-2" style={{ alignItems: "start" }}>
        <div className="card table-wrap" style={{ padding: 0 }}>
          <div style={{ padding: "14px 16px 8px", fontWeight: 700, fontSize: 14 }}>
            Workspace Members ({members.length})
          </div>
          <table>
            <thead><tr><th>Member</th><th>Role</th></tr></thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    <div className="muted" style={{ fontSize: 11.5 }}>{m.email}</div>
                  </td>
                  <td>
                    {canManage ? (
                      <select
                        aria-label={`Role for ${m.name}`}
                        className="select"
                        style={{ width: "auto", minHeight: 36 }}
                        value={m.role}
                        onChange={(e) => changeRole(m.id, e.target.value as WorkspaceRole)}
                      >
                        <option value="owner">Owner</option>
                        <option value="admin">Admin</option>
                        <option value="engineer">Engineer</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    ) : (
                      <span className="pill pill-slate">{m.role}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card stack">
          <div className="row" style={{ gap: 7 }}>
            <KeyRound size={16} color="#0f766e" />
            <strong>CI/CD Scoped API Keys</strong>
          </div>
          {canManage ? (
            <>
              <form className="row wrap" onSubmit={createKey}>
                <input
                  aria-label="New API key name"
                  className="input"
                  style={{ flex: 1, minWidth: 160 }}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="GitHub Actions Prod"
                  required
                />
                <button type="submit" className="btn btn-primary btn-sm"><Plus size={14} /> Create</button>
              </form>
              {freshKey && (
                <div className="success-box" role="status">
                  <strong>Save this API key (shown once):</strong><br />
                  <code>{freshKey}</code>
                </div>
              )}
              <div className="stack" style={{ gap: 8 }}>
                {keys.map((k) => (
                  <div key={k.id} className="row-between" style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--muted)" }}>
                    <div>
                      <strong style={{ fontSize: 13 }}>{k.name}</strong>
                      <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                        <code>{k.prefix}…</code> · {k.scopes}
                      </div>
                    </div>
                    {k.revokedAt ? (
                      <span className="pill pill-down">Revoked</span>
                    ) : (
                      <button type="button" className="btn btn-danger btn-sm" aria-label={`Revoke ${k.name}`} onClick={() => revokeKey(k.id)}>
                        <Trash2 size={12} /> Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                Endpoint: <code>POST /api/v1/monitors/:id/maintenance</code> with <code>Authorization: Bearer pw_live_...</code>
              </div>
            </>
          ) : (
            <div className="muted">Admin role required to view or manage API keys.</div>
          )}
        </div>
      </div>

      <div className="card table-wrap" style={{ padding: 0 }}>
        <div style={{ padding: "14px 16px 8px", fontWeight: 700, fontSize: 14 }}>Audit Log</div>
        <table>
          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>
            {logs.map((lg) => (
              <tr key={lg.id}>
                <td className="muted tabular" style={{ whiteSpace: "nowrap" }}>{new Date(lg.createdAt).toLocaleString()}</td>
                <td><strong>{lg.actorName}</strong></td>
                <td><code>{lg.action}</code></td>
                <td>{lg.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
