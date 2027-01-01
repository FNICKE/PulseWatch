import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, Laptop, LogOut, Plus, Save, Settings, ShieldCheck, Trash2 } from "lucide-react";
import { hasRole } from "../../shared/engine";
import type { WorkspaceMembership } from "../../shared/types";

interface SettingsViewProps {
  workspace: WorkspaceMembership;
  onUpdated: (nextSlug?: string) => void;
  onNotify: (msg: string) => void;
}

interface SessionItem {
  id: string;
  userAgent: string;
  ipAddress: string;
  createdAt: number;
  expiresAt: number;
  current: boolean;
}

export function SettingsView({ workspace, onUpdated, onNotify }: SettingsViewProps) {
  const canManage = hasRole(workspace.role, "admin");
  const [name, setName] = useState(workspace.name);
  const [statusTitle, setStatusTitle] = useState(workspace.statusPageTitle || `${workspace.name} Status`);
  const [isPublic, setIsPublic] = useState(workspace.statusPagePublic);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newWsName, setNewWsName] = useState("");
  const [creating, setCreating] = useState(false);

  // Security state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showCurPw, setShowCurPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [otpStatus, setOtpStatus] = useState<{ emailOtpEnabled: boolean; provider: string } | null>(null);

  async function loadSessions() {
    const [res, secRes] = await Promise.all([
      fetch("/api/auth/sessions", { credentials: "include" }),
      fetch("/api/auth/security-status", { credentials: "include" }),
    ]);
    if (res.ok) {
      const data = (await res.json()) as { sessions: SessionItem[] };
      setSessions(data.sessions);
    }
    if (secRes.ok) {
      setOtpStatus((await secRes.json()) as { emailOtpEnabled: boolean; provider: string });
    }
  }

  useEffect(() => {
    void loadSessions();
  }, []);

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/workspaces/${workspace.slug}/settings`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, statusPageTitle: statusTitle, statusPagePublic: isPublic }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save settings.");
      onNotify("Workspace settings saved.");
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  async function createWorkspace(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newWsName }),
      });
      const data = (await res.json()) as { slug?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "Could not create workspace.");
      setNewWsName("");
      onNotify(`Created workspace "${newWsName}"!`);
      onUpdated(data.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Creation failed.");
    } finally {
      setCreating(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    setPwBusy(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not update password.");
      setCurrentPassword("");
      setNewPassword("");
      onNotify("Password updated & other sessions revoked.");
      await loadSessions();
    } catch (err) {
      setPwError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setPwBusy(false);
    }
  }

  async function revokeSession(id: string) {
    await fetch(`/api/auth/sessions/${id}`, { method: "DELETE", credentials: "include" });
    onNotify("Session revoked.");
    await loadSessions();
  }

  async function logoutAll() {
    await fetch("/api/auth/logout-all", { method: "POST", credentials: "include" });
    window.location.href = "/";
  }

  return (
    <div className="stack">
      <div>
        <h1 className="page-title">Workspace Settings &amp; Security</h1>
        <div className="muted">Configure branding, public status visibility, password policy, and active sessions.</div>
      </div>

      {error && <div className="error-box" role="alert">{error}</div>}

      <div className="grid-2" style={{ alignItems: "start" }}>
        <form className="card stack" onSubmit={saveSettings}>
          <div className="row" style={{ gap: "0.5rem" }}>
            <Settings size={16} color="var(--accent)" />
            <h2 className="card-title">General &amp; Status Page</h2>
          </div>

          <div className="field">
            <label htmlFor="ws-name">Workspace name</label>
            <input id="ws-name" className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={!canManage} required />
          </div>
          <div className="field">
            <label htmlFor="ws-slug">Workspace slug (read-only)</label>
            <input id="ws-slug" className="input" value={workspace.slug} disabled />
          </div>
          <div className="field">
            <label htmlFor="ws-status-title">Public Status Page title</label>
            <input id="ws-status-title" className="input" value={statusTitle} onChange={(e) => setStatusTitle(e.target.value)} disabled={!canManage} required />
          </div>
          <label className="row" style={{ fontSize: "0.85rem", fontWeight: 600, cursor: canManage ? "pointer" : "default" }}>
            <input type="checkbox" checked={isPublic} disabled={!canManage} onChange={(e) => setIsPublic(e.target.checked)} />
            Allow public visitors at <code>/status/{workspace.slug}</code>
          </label>

          {canManage ? (
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={14} /> {saving ? "Saving..." : "Save Changes"}
            </button>
          ) : (
            <div className="muted">Admin role required to change workspace settings.</div>
          )}
        </form>

        <form className="card stack" onSubmit={createWorkspace}>
          <div className="row" style={{ gap: "0.5rem" }}>
            <Plus size={16} color="var(--accent)" />
            <h2 className="card-title">Create Another Workspace</h2>
          </div>
          <div className="muted">Separate staging, client projects, or production teams cleanly inside PulseWatch.</div>
          <div className="field">
            <label htmlFor="new-ws-name">New workspace name</label>
            <input id="new-ws-name" className="input" value={newWsName} onChange={(e) => setNewWsName(e.target.value)} placeholder="e.g. Staging Environment" required />
          </div>
          <button type="submit" className="btn btn-dark" disabled={creating}>
            <Plus size={14} /> {creating ? "Creating..." : "Create Workspace"}
          </button>
        </form>
      </div>

      {/* Security Section */}
      <div className="grid-2" style={{ alignItems: "start" }}>
        <form className="card stack" onSubmit={changePassword}>
          <div className="row" style={{ gap: "0.5rem" }}>
            <KeyRound size={16} color="var(--accent)" />
            <h2 className="card-title">Change Password</h2>
          </div>
          <div className="muted">Requires 8+ characters with at least one letter and one number. Automatically signs out other devices.</div>
          <div className="field">
            <label htmlFor="sec-cur-pw">Current password</label>
            <div className="pw-wrap">
              <input id="sec-cur-pw" className="input" type={showCurPw ? "text" : "password"} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
              <button type="button" className="pw-toggle" onClick={() => setShowCurPw((v) => !v)} aria-label={showCurPw ? "Hide current password" : "Show current password"} aria-pressed={showCurPw}>
                {showCurPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="sec-new-pw">New password</label>
            <div className="pw-wrap">
              <input id="sec-new-pw" className="input" type={showNewPw ? "text" : "password"} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} required placeholder="Min 8 chars, letter + number" />
              <button type="button" className="pw-toggle" onClick={() => setShowNewPw((v) => !v)} aria-label={showNewPw ? "Hide new password" : "Show new password"} aria-pressed={showNewPw}>
                {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          {pwError && <div className="error-box" role="alert">{pwError}</div>}
          <button type="submit" className="btn btn-primary" disabled={pwBusy}>
            <ShieldCheck size={15} /> {pwBusy ? "Updating..." : "Update Password"}
          </button>
        </form>

        <div className="card stack">
          <div className="row-between">
            <div className="row" style={{ gap: "0.5rem" }}>
              <Laptop size={16} color="var(--accent)" />
              <h2 className="card-title">Active Sessions ({sessions.length})</h2>
            </div>
            <button type="button" className="btn btn-danger btn-sm" onClick={logoutAll}>
              <LogOut size={13} /> Sign Out All
            </button>
          </div>
          <div className="stack" style={{ gap: "0.5rem" }}>
            {sessions.map((s) => (
              <div
                key={s.id}
                className="row-between"
                style={{
                  padding: "0.625rem 0.75rem",
                  borderRadius: "var(--radius-sm)",
                  border: "0.0625rem solid var(--border-subtle)",
                  background: "var(--muted)",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row wrap" style={{ gap: "0.375rem" }}>
                    <code style={{ fontSize: "0.7rem" }}>{s.ipAddress}</code>
                    {s.current && <span className="pill pill-up">Current</span>}
                  </div>
                  <div className="muted" style={{ fontSize: "0.72rem", marginTop: "0.2rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {s.userAgent}
                  </div>
                  <div className="muted tabular" style={{ fontSize: "0.68rem" }}>
                    Signed in {new Date(s.createdAt).toLocaleString()}
                  </div>
                </div>
                {!s.current && (
                  <button type="button" className="btn btn-danger btn-sm" aria-label="Revoke session" onClick={() => revokeSession(s.id)}>
                    <Trash2 size={12} /> Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="muted" style={{ fontSize: "0.72rem" }}>
            Protected with CSP, HSTS, X-Frame-Options: DENY, Same-Origin CSRF checks, PBKDF2-SHA256 hashing &amp; brute-force lockout (5 fails → 15m lock).
          </div>
          {otpStatus && (
            <div
              className="row-between"
              style={{
                padding: "0.625rem 0.75rem",
                borderRadius: "var(--radius-sm)",
                border: "0.0625rem solid var(--border-subtle)",
                background: "var(--muted)",
                fontSize: "0.78rem",
              }}
            >
              <strong>Email 6-Digit Login OTP</strong>
              <span className={`pill ${otpStatus.emailOtpEnabled ? "pill-up" : "pill-soft"}`}>
                {otpStatus.provider === "brevo"
                  ? "Active (Brevo)"
                  : otpStatus.provider === "resend"
                    ? "Active (Resend)"
                    : otpStatus.provider === "preview"
                      ? "Preview Mode"
                      : "Add BREVO_API_KEY / RESEND_API_KEY"}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
