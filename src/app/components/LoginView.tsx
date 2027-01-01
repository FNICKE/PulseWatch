import { useEffect, useState, type FormEvent } from "react";
import { Activity, ArrowLeft, BarChart3, BellRing, ExternalLink, Eye, EyeOff, Lock, MailCheck, RefreshCw, Shield, Zap } from "lucide-react";
import { api, ApiError } from "../api";
import { PulseWatchLogo } from "./PulseWatchLogo";

interface LoginViewProps {
  onSuccess: () => void;
  onOpenStatus: (slug: string) => void;
}

interface OtpChallenge {
  challengeId: string;
  maskedEmail: string;
  deliveryMode: "brevo" | "resend" | "preview";
  previewCode?: string;
}

export function LoginView({ onSuccess, onOpenStatus }: LoginViewProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [otp, setOtp] = useState<OtpChallenge | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setInterval(() => setResendIn((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [resendIn]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        const res = await api.login(email, password);
        if (res.requiresOtp && res.challengeId) {
          setOtp({
            challengeId: res.challengeId,
            maskedEmail: res.maskedEmail ?? email,
            deliveryMode: res.deliveryMode ?? "resend",
            previewCode: res.previewCode,
          });
          setOtpCode("");
          setResendIn(60);
          return;
        }
        setError("Email verification is required before signing in.");
      } else {
        const res = await api.register(name, email, password, workspaceName || undefined);
        if (res.requiresOtp && res.challengeId) {
          setOtp({
            challengeId: res.challengeId,
            maskedEmail: res.maskedEmail ?? email,
            deliveryMode: res.deliveryMode ?? "resend",
            previewCode: res.previewCode,
          });
          setOtpCode("");
          setResendIn(60);
          return;
        }
        setError("Email verification is required before accessing your workspace.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e: FormEvent) {
    e.preventDefault();
    if (!otp) return;
    setError(null);
    setBusy(true);
    try {
      await api.verifyOtp(otp.challengeId, otpCode);
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    if (!otp || resendIn > 0) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.resendOtp(otp.challengeId);
      setOtp({ ...otp, previewCode: res.previewCode, deliveryMode: res.deliveryMode });
      setResendIn(60);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not resend code.");
    } finally {
      setBusy(false);
    }
  }

  async function demoLogin(demoEmail: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await api.login(demoEmail, "demo123");
      if (res.requiresOtp && res.challengeId) {
        setOtp({
          challengeId: res.challengeId,
          maskedEmail: res.maskedEmail ?? demoEmail,
          deliveryMode: res.deliveryMode ?? "resend",
          previewCode: res.previewCode,
        });
        setOtpCode("");
        setResendIn(60);
        return;
      }
      setError("Email verification is required before signing in.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Demo login failed.");
    } finally {
      setBusy(false);
    }
  }

  if (otp) {
    return (
      <div className="stack">
        <div className="card stack" style={{ textAlign: "center", padding: "1.75rem 1.375rem" }}>
          <div style={{ margin: "0 auto" }}>
            <MailCheck size={42} color="var(--accent)" />
          </div>
          <h1 className="page-title" style={{ fontSize: "1.45rem" }}>Verify your email</h1>
          <p className="muted" style={{ margin: 0 }}>
            We sent a 6-digit login code to <strong>{otp.maskedEmail}</strong>. It expires in 10 minutes.
          </p>

          {otp.deliveryMode === "preview" && otp.previewCode && (
            <div className="success-box" role="status">
              Local preview code: <code style={{ fontWeight: 800, fontSize: "0.95rem" }}>{otp.previewCode}</code>
            </div>
          )}

          <form onSubmit={verifyOtp} className="stack" style={{ textAlign: "left" }}>
            <div className="field">
              <label htmlFor="otp-code">6-digit verification code</label>
              <input
                id="otp-code"
                className="input tabular"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                required
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "1.5rem",
                  fontWeight: 800,
                  letterSpacing: "0.45rem",
                  textAlign: "center",
                }}
              />
            </div>

            {error && <div className="error-box" role="alert">{error}</div>}

            <button type="submit" className="btn btn-primary" disabled={busy || otpCode.length !== 6}>
              <Activity size={15} /> {busy ? "Verifying..." : "Verify & Sign In"}
            </button>
          </form>

          <div className="row-between">
            <button type="button" className="btn btn-sec btn-sm" onClick={() => { setOtp(null); setError(null); }}>
              <ArrowLeft size={13} /> Back to login
            </button>
            <button type="button" className="btn btn-sec btn-sm" disabled={busy || resendIn > 0} onClick={handleResend}>
              <RefreshCw size={13} /> {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="card stack" style={{ textAlign: "center", padding: "1.75rem 1.375rem", gap: "0.75rem" }}>
        <div style={{ margin: "0 auto", display: "grid", placeItems: "center" }}>
          <PulseWatchLogo size={62} />
        </div>
        <div>
          <h1 className="page-title" style={{ fontSize: "1.625rem" }}>PulseWatch</h1>
          <p className="muted" style={{ margin: "0.375rem 0 0", fontSize: "0.85rem" }}>
            Edge uptime monitoring, anti-flap incident war rooms, HMAC webhooks &amp; live status pages.
          </p>
        </div>
        <div className="feature-chips" style={{ textAlign: "left" }}>
          <div className="feature-chip"><Zap size={13} color="var(--accent)" /> 1-min edge checks</div>
          <div className="feature-chip"><BellRing size={13} color="var(--accent)" /> HMAC alert routing</div>
          <div className="feature-chip"><Lock size={13} color="var(--accent)" /> Email OTP &amp; SSRF guard</div>
          <div className="feature-chip"><BarChart3 size={13} color="var(--accent)" /> 90-day status bars</div>
        </div>
      </div>

      <div className="card stack">
        <div className="row" style={{ gap: "0.375rem" }}>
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
            <div className="pw-wrap">
              <input
                id="auth-password"
                className="input"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={mode === "register" ? 8 : 6}
                placeholder={mode === "register" ? "Min 8 chars, letter + number" : "Enter password"}
              />
              <button
                type="button"
                className="pw-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                title={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create Account & Workspace"}
          </button>
        </form>
      </div>

      <div className="card stack">
        <div className="row" style={{ fontSize: "0.8125rem", fontWeight: 700 }}>
          <Shield size={15} color="var(--accent)" />
          Instant Demo Accounts (Acme Corp)
        </div>
        <div className="row wrap">
          <button type="button" className="btn btn-sec" style={{ flex: 1, minWidth: "10rem" }} disabled={busy} onClick={() => demoLogin("priya@acme.dev")}>
            Owner (priya@acme.dev)
          </button>
          <button type="button" className="btn btn-sec" style={{ flex: 1, minWidth: "10rem" }} disabled={busy} onClick={() => demoLogin("guest@acme.dev")}>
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
