import { useState, type FormEvent } from "react";
import { BarChart3, BellRing, ExternalLink, Lock, Shield, Zap } from "lucide-react";
import { PulseWatchLogo } from "./PulseWatchLogo";
import { api, ApiError } from "../api";

interface LoginViewProps {
  onSuccess: () => void;
  onOpenStatus: (slug: string) => void;
}

export function LoginView({ onSuccess, onOpenStatus }: LoginViewProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        await api.login(email, password);
      } else {
        await api.register(name, email, password, workspaceName || undefined);
      }
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function demoLogin(demoEmail: string) {
    setError(null);
    setBusy(true);
    try {
      await api.login(demoEmail, "demo123");
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Demo login failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="card stack" style={{ textAlign: "center", padding: "28px 22px", gap: 12 }}>
        <div style={{ margin: "0 auto", display: "grid", placeItems: "center" }}>
          <PulseWatchLogo size={62} />
        </div>
        <div>
          <h1 className="page-title" style={{ fontSize: 26 }}>PulseWatch</h1>
          <p className="muted" style={{ margin: "6px 0 0", fontSize: 13.5 }}>
            Edge uptime monitoring, anti-flap incident war rooms, HMAC webhooks &amp; live status pages.
          </p>
        </div>
        <div className="feature-chips" style={{ textAlign: "left" }}>
          <div className="feature-chip"><Zap size={13} color="#0f766e" /> 1-min edge checks</div>
          <div className="feature-chip"><BellRing size={13} color="#0f766e" /> HMAC alert routing</div>
          <div className="feature-chip"><Lock size={13} color="#0f766e" /> SSRF-safe guard</div>
          <div className="feature-chip"><BarChart3 size={13} color="#0f766e" /> 90-day status bars</div>
        </div>
      </div>

      <div className="card stack">
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className={`btn ${mode === "login" ? "btn-dark" : "btn-sec"}`}
            style={{ flex: 1 }}
            onClick={() => setMode("login")}
          >
            Log in
          </button>
          <button
            type="button"
            className={`btn ${mode === "register" ? "btn-dark" : "btn-sec"}`}
            style={{ flex: 1 }}
            onClick={() => setMode("register")}
          >
            Create Workspace
          </button>
        </div>

        <form onSubmit={submit} className="stack">
          {mode === "register" && (
            <>
              <div className="field">
                <label htmlFor="auth-name">Your name</label>
                <input id="auth-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Priya Patel" />
              </div>
              <div className="field">
                <label htmlFor="auth-workspace">Workspace name</label>
                <input id="auth-workspace" className="input" value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="Acme Corp" />
              </div>
            </>
          )}
          <div className="field">
            <label htmlFor="auth-email">Work email</label>
            <input id="auth-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@company.com" />
          </div>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input id="auth-password" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === "register" ? 8 : 6} placeholder={mode === "register" ? "Min 8 chars, letter + number" : "Enter password"} />
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create Account & Workspace"}
          </button>
        </form>
      </div>

      <div className="card stack">
        <div className="row" style={{ fontSize: 13, fontWeight: 700 }}>
          <Shield size={15} color="#0f766e" />
          Instant Demo Accounts (Acme Corp)
        </div>
        <div className="row wrap">
          <button type="button" className="btn btn-sec" style={{ flex: 1, minWidth: 160 }} disabled={busy} onClick={() => demoLogin("priya@acme.dev")}>
            Owner (priya@acme.dev)
          </button>
          <button type="button" className="btn btn-sec" style={{ flex: 1, minWidth: 160 }} disabled={busy} onClick={() => demoLogin("guest@acme.dev")}>
            Viewer (guest@acme.dev)
          </button>
        </div>
        <button type="button" className="btn btn-sec" onClick={() => onOpenStatus("acme")}>
          <ExternalLink size={14} />
          Preview Public Status Page (/status/acme)
        </button>
      </div>
    </div>
  );
}
