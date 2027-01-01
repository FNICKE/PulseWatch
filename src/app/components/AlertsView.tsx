import { useEffect, useState, type FormEvent } from "react";
import { Bell, Plus, Send, Trash2 } from "lucide-react";
import { hasRole } from "../../shared/engine";
import type { AlertChannelItem, WorkspaceMembership } from "../../shared/types";
import { api, ApiError } from "../api";

interface AlertsViewProps {
  workspace: WorkspaceMembership;
  onNotify: (msg: string) => void;
}

export function AlertsView({ workspace, onNotify }: AlertsViewProps) {
  const canManage = hasRole(workspace.role, "admin");
  const [channels, setChannels] = useState<AlertChannelItem[]>([]);
  const [name, setName] = useState("");
  const [type, setType] = useState<"slack" | "discord" | "webhook">("webhook");
  const [targetUrl, setTargetUrl] = useState("");
  const [cooldownSec, setCooldownSec] = useState(300);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await api.alerts(workspace.slug);
    setChannels(res.channels);
  }

  useEffect(() => {
    void load();
  }, [workspace.slug]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNewSecret(null);
    try {
      const res = await api.createAlert(workspace.slug, { name, type, targetUrl, cooldownSec });
      setNewSecret(res.signingSecret);
      setName("");
      setTargetUrl("");
      onNotify("Alert channel added with HMAC signing secret.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add channel.");
    }
  }

  async function handleTest(id: number) {
    const res = await api.testAlert(workspace.slug, id);
    const first = res.outcomes[0];
    onNotify(first?.ok ? `Test ping delivered (HTTP ${first.statusCode}).` : `Test ping failed: ${first?.error ?? "unknown"}`);
    await load();
  }

  async function handleDelete(id: number) {
    await api.deleteAlert(workspace.slug, id);
    onNotify("Alert channel deleted.");
    await load();
  }

  return (
    <div className="stack">
      <div>
        <h1 className="page-title">Alerts &amp; Signed Webhooks</h1>
        <p className="muted" style={{ margin: "3px 0 0" }}>
          Slack, Discord &amp; HMAC-SHA256 webhooks with cooldown deduplication and delivery logs.
        </p>
      </div>

      {canManage && (
        <form className="card stack" onSubmit={handleCreate}>
          <strong style={{ fontSize: 14 }}>Add Alert Channel</strong>
          <div className="row wrap" style={{ alignItems: "end" }}>
            <div className="field" style={{ flex: 1, minWidth: 160 }}>
              <label htmlFor="alert-name">Channel name</label>
              <input id="alert-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="On-call Webhook" required />
            </div>
            <div className="field" style={{ width: 120 }}>
              <label htmlFor="alert-type">Type</label>
              <select id="alert-type" className="select" value={type} onChange={(e) => setType(e.target.value as "slack" | "discord" | "webhook")}>
                <option value="webhook">Webhook</option>
                <option value="slack">Slack</option>
                <option value="discord">Discord</option>
              </select>
            </div>
            <div className="field" style={{ flex: 2, minWidth: 220 }}>
              <label htmlFor="alert-url">Target URL</label>
              <input id="alert-url" className="input" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="https://example.com/webhooks/pulsewatch" required />
            </div>
            <div className="field" style={{ width: 112 }}>
              <label htmlFor="alert-cooldown">Cooldown (s)</label>
              <input id="alert-cooldown" className="input" type="number" min={60} max={3600} value={cooldownSec} onChange={(e) => setCooldownSec(Number(e.target.value))} />
            </div>
            <button type="submit" className="btn btn-primary"><Plus size={15} /> Add</button>
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
          {newSecret && (
            <div className="success-box" role="status">
              <strong>Copy your HMAC signing secret now (shown once):</strong> <code>{newSecret}</code>
            </div>
          )}
        </form>
      )}

      <div className="grid-2">
        {channels.map((ch) => (
          <div key={ch.id} className="card stack">
            <div className="row-between">
              <div className="row wrap" style={{ gap: 8 }}>
                <Bell size={16} color="#0f766e" />
                <strong>{ch.name}</strong>
                <span className="pill pill-slate">{ch.type.toUpperCase()}</span>
              </div>
              <span className="pill pill-teal tabular">Cooldown {ch.cooldownSec}s</span>
            </div>
            <div className="muted"><code>{ch.targetUrl}</code></div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              Header: <code>X-PulseWatch-Signature: t=&lt;ts&gt;,v1=&lt;hmac-sha256&gt;</code>
            </div>

            {ch.recentDeliveries.length > 0 && (
              <div style={{ background: "var(--muted)", borderRadius: 10, padding: 10, border: "1px solid var(--border)" }}>
                <div className="muted" style={{ fontSize: 11, fontWeight: 700, marginBottom: 6 }}>Recent Deliveries</div>
                {ch.recentDeliveries.map((d) => (
                  <div key={d.id} className="row-between" style={{ fontSize: 12, padding: "3px 0" }}>
                    <span><code>{d.eventType}</code></span>
                    <span className={`pill ${d.ok ? "pill-up" : "pill-down"}`}>
                      {d.ok ? `HTTP ${d.statusCode ?? 200}` : d.errorMessage || "Failed"}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {canManage && (
              <div className="row wrap">
                <button type="button" className="btn btn-sec btn-sm" onClick={() => handleTest(ch.id)}>
                  <Send size={13} /> Test Ping
                </button>
                <button type="button" className="btn btn-danger btn-sm" aria-label={`Remove ${ch.name}`} onClick={() => handleDelete(ch.id)}>
                  <Trash2 size={13} /> Remove
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
