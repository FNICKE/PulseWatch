import { useEffect, useState } from "react";
import { ArrowLeft, Copy, RefreshCw } from "lucide-react";
import { formatDuration } from "../../shared/engine";
import type { PublicStatusPayload } from "../../shared/types";
import { api } from "../api";
import { StatePill, UptimeBars } from "./StatusBadge";

interface PublicStatusViewProps {
  slug: string;
  embedded?: boolean;
  onBack: () => void;
  onNotify: (msg: string) => void;
}

export function PublicStatusView({ slug, embedded = false, onBack, onNotify }: PublicStatusViewProps) {
  const [data, setData] = useState<PublicStatusPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      setData(await api.publicStatus(slug));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load status page.");
    }
  }

  useEffect(() => {
    void load();
  }, [slug]);

  async function copyShareLink() {
    await navigator.clipboard.writeText(`${window.location.origin}/status/${slug}`).catch(() => {});
    onNotify("Public status page link copied!");
  }

  const bannerBg =
    data?.overall === "outage"
      ? "linear-gradient(135deg, #7f1d1d 0%, #b91c1c 100%)"
      : data?.overall === "degraded"
        ? "linear-gradient(135deg, #78350f 0%, #b45309 100%)"
        : "linear-gradient(135deg, #14532d 0%, #15803d 100%)";
  const bannerLabel =
    data?.overall === "outage"
      ? "Major Service Outage"
      : data?.overall === "degraded"
        ? "Partial Degradation / Maintenance"
        : "All Systems Operational";

  return (
    <div className="stack" style={embedded ? undefined : { maxWidth: "56.25rem", margin: "0 auto" }}>
      <div className="row-between">
        <button type="button" className="btn btn-sec btn-sm" onClick={onBack}>
          <ArrowLeft size={14} /> {embedded ? "Back to Overview" : "Back to PulseWatch"}
        </button>
        <div className="row wrap" style={{ gap: "0.375rem" }}>
          <a
            className="btn btn-sec btn-sm"
            href={`/status/${slug}`}
            target="_blank"
            rel="noreferrer"
          >
            Open Live URL
          </a>
          <button type="button" className="btn btn-sec btn-sm" onClick={copyShareLink}>
            <Copy size={13} /> Share URL
          </button>
          <button type="button" className="btn btn-sec btn-sm" onClick={load} aria-label="Refresh status page">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="error-box" role="alert">{error}</div>}
      {data && (
        <>
          <div className="card" style={{ background: bannerBg, color: "#fff", border: "none", padding: 26 }}>
            <div className="row-between">
              <div>
                <div style={{ fontSize: 12, opacity: 0.88, fontWeight: 700, letterSpacing: "0.03em", textTransform: "uppercase" }}>
                  {data.workspaceName}
                </div>
                <h1 className="page-title" style={{ color: "#fff", marginTop: 4 }}>{data.title}</h1>
              </div>
              <span className="pill" style={{ background: "rgba(255,255,255,0.2)", color: "#fff", fontSize: 13, padding: "7px 14px" }}>
                {data.overall === "outage" && <span className="down-dot" style={{ background: "#fecaca" }} aria-hidden="true" />}
                {data.overall === "operational" && <span className="live-dot" style={{ background: "#bbf7d0" }} aria-hidden="true" />}
                {bannerLabel}
              </span>
            </div>
          </div>

          {data.activeIncidents.length > 0 && (
            <div className="card stack" style={{ borderColor: "#fecaca", background: "#fef2f2" }}>
              <strong style={{ color: "#991b1b" }}>Active Incidents</strong>
              {data.activeIncidents.map((i) => (
                <div key={i.id}>
                  <div className="row-between">
                    <strong style={{ color: "#7f1d1d" }}>{i.code} — {i.title}</strong>
                    <span className="pill pill-down">{i.status.toUpperCase()}</span>
                  </div>
                  <div className="muted" style={{ color: "#991b1b", fontSize: 12.5, marginTop: 3 }}>
                    {i.updates[0]?.message ?? "Investigating."}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card stack">
            <strong style={{ fontSize: 15 }}>System Components (90-Day History)</strong>
            {data.components.map((c, idx) => (
              <div
                key={c.id}
                style={{
                  paddingBottom: idx === data.components.length - 1 ? 0 : 14,
                  borderBottom: idx === data.components.length - 1 ? "none" : "1px solid var(--border)",
                }}
              >
                <div className="row-between">
                  <div className="row wrap" style={{ gap: 8 }}>
                    <strong>{c.name}</strong>
                    <StatePill state={c.state} />
                  </div>
                  <span className="muted tabular" style={{ fontSize: 12 }}>
                    <strong>{c.uptime90d}%</strong> uptime {c.lastLatencyMs ? `· ${c.lastLatencyMs}ms` : ""}
                  </span>
                </div>
                <UptimeBars rollups={c.rollups} />
              </div>
            ))}
          </div>

          <div className="card stack">
            <strong style={{ fontSize: 15 }}>Recent Resolved Incidents</strong>
            {data.recentIncidents.length === 0 ? (
              <div className="muted">No recent incidents.</div>
            ) : (
              data.recentIncidents.map((i) => (
                <div key={i.id} className="row-between">
                  <div>
                    <strong>{i.code} — {i.title}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{i.rootCause ?? "Resolved."}</div>
                  </div>
                  <span className="pill pill-up tabular">{formatDuration(i.durationSec)}</span>
                </div>
              ))
            )}
          </div>

          <div className="muted" style={{ textAlign: "center", fontSize: 12 }}>
            Powered by <strong>PulseWatch</strong> · Last updated {new Date(data.updatedAt).toLocaleTimeString()}
          </div>
        </>
      )}
    </div>
  );
}
