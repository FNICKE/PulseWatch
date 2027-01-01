import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BarChart3, Bell, CalendarClock, ExternalLink, LayoutDashboard, LogOut, Radar, ScrollText, Settings, Users } from "lucide-react";
import { PulseWatchLogo } from "./components/PulseWatchLogo";
import type { DashboardSummary, IncidentItem, MonitorItem, PublicUser, WorkspaceMembership } from "../shared/types";
import { api } from "./api";
import { AlertsView } from "./components/AlertsView";
import { AnalyticsView } from "./components/AnalyticsView";
import { CheckLogsView } from "./components/CheckLogsView";
import { DashboardView } from "./components/DashboardView";
import { IncidentsView } from "./components/IncidentsView";
import { LoginView } from "./components/LoginView";
import { MaintenanceView } from "./components/MaintenanceView";
import { MonitorsView } from "./components/MonitorsView";
import { PublicStatusView } from "./components/PublicStatusView";
import { SettingsView } from "./components/SettingsView";
import { TeamView } from "./components/TeamView";

type Tab = "dashboard" | "monitors" | "incidents" | "analytics" | "logs" | "maintenance" | "alerts" | "team" | "settings" | "status";
type Theme = "swiss" | "obsidian" | "editorial" | "cyber";

const THEMES: Array<{ id: Theme; label: string; swatch: string }> = [
  { id: "swiss", label: "Swiss", swatch: "#2563eb" },
  { id: "obsidian", label: "Dark", swatch: "#10b981" },
  { id: "editorial", label: "Light", swatch: "#4f46e5" },
  { id: "cyber", label: "Cyber", swatch: "#22d3ee" },
];

const TAB_TITLES: Record<Tab, string> = {
  dashboard: "Operations Overview",
  monitors: "Monitors & Check Rules",
  incidents: "Incident War Room",
  analytics: "Analytics & SLA Reports",
  logs: "Edge Check Logs",
  maintenance: "Maintenance Windows",
  alerts: "Alerts & Webhooks",
  team: "Team, RBAC & API Keys",
  settings: "Workspace Settings",
  status: "Public Status Page",
};

function ThemeSwitcher({ theme, onChange, light = false }: { theme: Theme; onChange: (t: Theme) => void; light?: boolean }) {
  return (
    <div className={`theme-switcher ${light ? "light" : ""}`} role="group" aria-label="Choose UI theme">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`theme-btn ${theme === t.id ? "active" : ""}`}
          onClick={() => onChange(t.id)}
          aria-pressed={theme === t.id}
          title={`Switch to ${t.label} theme`}
        >
          <span className="theme-swatch" style={{ background: t.swatch }} />
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = window.localStorage.getItem("pw_theme");
    return saved === "obsidian" || saved === "editorial" || saved === "cyber" || saved === "swiss" ? saved : "swiss";
  });

  const [publicSlug, setPublicSlug] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/status\/([a-z0-9-]+)$/i);
    return match ? match[1] : null;
  });

  const [user, setUser] = useState<PublicUser | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceMembership[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>("");
  const [tab, setTab] = useState<Tab>("dashboard");
  const [loading, setLoading] = useState(true);

  const [workspace, setWorkspace] = useState<WorkspaceMembership | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [monitors, setMonitors] = useState<MonitorItem[]>([]);
  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("pw_theme", theme);
  }, [theme]);

  const switchTab = useCallback((next: Tab) => {
    setTab(next);
    if (next !== "status" && window.location.pathname.startsWith("/status/")) {
      window.history.pushState({}, "", "/");
      setPublicSlug(null);
    }
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const loadSession = useCallback(async () => {
    setLoading(true);
    try {
      const me = await api.me();
      setUser(me.user);
      setWorkspaces(me.workspaces);
      setActiveSlug((prev) => prev || me.workspaces[0]?.slug || "");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(async (slug: string) => {
    if (!slug) return;
    const data = await api.dashboard(slug);
    setWorkspace(data.workspace);
    setSummary(data.summary);
    setMonitors(data.monitors);
    setIncidents(data.incidents);
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (user && activeSlug) {
      void loadDashboard(activeSlug);
    }
  }, [user, activeSlug, loadDashboard]);

  // If a logged-in user lands directly on /status/:slug, show the Status tab inside the dashboard.
  useEffect(() => {
    if (user && publicSlug) {
      setTab("status");
    }
  }, [user, publicSlug]);

  async function handleRunCheck(monitorId: number, simulate?: "fail" | "pass") {
    const res = await api.runCheck(activeSlug, monitorId, simulate);
    const ev = res.result.event;
    if (ev === "open_incident") notify("2nd failure confirmed — incident auto-opened!");
    else if (ev === "soft_fail") notify("Soft fail (1/2) — retrying before alerting!");
    else if (ev === "flap_recovered") notify("Transient blip recovered — zero false-positive alerts!");
    else if (ev === "resolve_incident") notify("Monitor recovered — incident auto-resolved!");
    else notify(`Check complete: ${res.result.ok ? "UP" : "DOWN"} (${res.result.latencyMs}ms)`);
    await loadDashboard(activeSlug);
  }

  async function handleLogout() {
    await api.logout();
    setUser(null);
    setWorkspaces([]);
    setActiveSlug("");
    setWorkspace(null);
    notify("Signed out.");
  }

  const openCount = summary?.activeIncidents ?? 0;

  // External visitors (not logged in) visiting /status/:slug get the standalone public status page.
  if (publicSlug && !user && !loading) {
    return (
      <div className="shell">
        <main className="main">
          <div style={{ maxWidth: "20rem", margin: "0 auto 0.875rem" }}>
            <ThemeSwitcher theme={theme} onChange={setTheme} light />
          </div>
          <PublicStatusView
            slug={publicSlug}
            embedded={false}
            onBack={() => {
              window.history.pushState({}, "", "/");
              setPublicSlug(null);
            }}
            onNotify={notify}
          />
        </main>
        {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="shell">
        <main className="main narrow">
          <div className="card muted" style={{ textAlign: "center", padding: 32 }}>Loading PulseWatch...</div>
        </main>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="shell">
        <main className="main narrow">
          <div style={{ marginBottom: 14 }}>
            <ThemeSwitcher theme={theme} onChange={setTheme} light />
          </div>
          <LoginView
            onSuccess={() => void loadSession()}
            onOpenStatus={(slug) => {
              window.history.pushState({}, "", `/status/${slug}`);
              setPublicSlug(slug);
            }}
          />
        </main>
        {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="app-layout">
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label="Sidebar navigation">
        <button type="button" className="sb-brand" onClick={() => switchTab("dashboard")}>
          <PulseWatchLogo size={38} />
          <div>
            <div className="brand-name">PulseWatch</div>
            <div className="brand-sub">{workspace?.name ?? "Workspace"}</div>
          </div>
        </button>

        {workspaces.length > 1 && (
          <select
            aria-label="Select workspace"
            className="select sb-select"
            value={activeSlug}
            onChange={(e) => setActiveSlug(e.target.value)}
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.slug}>{w.name}</option>
            ))}
          </select>
        )}

        <nav className="sb-nav">
          <div className="sb-label">Observability</div>
          <button type="button" className={`sb-item ${tab === "dashboard" ? "active" : ""}`} onClick={() => switchTab("dashboard")}>
            <LayoutDashboard size={17} /> Overview
          </button>
          <button type="button" className={`sb-item ${tab === "monitors" ? "active" : ""}`} onClick={() => switchTab("monitors")}>
            <Radar size={17} /> Monitors
          </button>
          <button type="button" className={`sb-item ${tab === "incidents" ? "active" : ""}`} onClick={() => switchTab("incidents")}>
            <AlertTriangle size={17} /> Incidents
            {openCount > 0 && <span className="sb-count">{openCount}</span>}
          </button>
          <button type="button" className={`sb-item ${tab === "analytics" ? "active" : ""}`} onClick={() => switchTab("analytics")}>
            <BarChart3 size={17} /> Analytics &amp; SLA
          </button>
          <button type="button" className={`sb-item ${tab === "logs" ? "active" : ""}`} onClick={() => switchTab("logs")}>
            <ScrollText size={17} /> Check Logs
          </button>

          <div className="sb-label" style={{ marginTop: "0.5rem" }}>Operations</div>
          <button type="button" className={`sb-item ${tab === "maintenance" ? "active" : ""}`} onClick={() => switchTab("maintenance")}>
            <CalendarClock size={17} /> Maintenance
          </button>
          <button type="button" className={`sb-item ${tab === "alerts" ? "active" : ""}`} onClick={() => switchTab("alerts")}>
            <Bell size={17} /> Alerts &amp; Webhooks
          </button>

          <div className="sb-label" style={{ marginTop: "0.5rem" }}>Workspace</div>
          <button type="button" className={`sb-item ${tab === "team" ? "active" : ""}`} onClick={() => switchTab("team")}>
            <Users size={17} /> Team &amp; API Keys
          </button>
          <button type="button" className={`sb-item ${tab === "settings" ? "active" : ""}`} onClick={() => switchTab("settings")}>
            <Settings size={17} /> Settings
          </button>

          {workspace && (
            <button
              type="button"
              className={`sb-item ${tab === "status" ? "active" : ""}`}
              style={{ marginTop: "0.625rem" }}
              onClick={() => {
                setPublicSlug(workspace.slug);
                window.history.pushState({}, "", `/status/${workspace.slug}`);
                setTab("status");
              }}
            >
              <ExternalLink size={16} /> Public Status Page
            </button>
          )}
        </nav>

        <div className="sb-footer">
          <div className="sb-label" style={{ padding: "0 2px" }}>UI Style</div>
          <ThemeSwitcher theme={theme} onChange={setTheme} />
          <div className="sb-user">
            <div className="row" style={{ gap: 9, minWidth: 0 }}>
              <div className="sb-avatar">{user.name.slice(0, 1).toUpperCase()}</div>
              <div style={{ minWidth: 0 }}>
                <div className="sb-user-name">
                  {user.name}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--sidebar-muted)", textTransform: "capitalize" }}>
                  {workspace?.role ?? "member"} · {workspace?.plan ?? "free"}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              style={{ background: "transparent", borderColor: "transparent", color: "var(--sidebar-muted)", padding: 6, boxShadow: "none" }}
              onClick={handleLogout}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="content-col">
        <header className="mobile-header">
          <div className="row" style={{ gap: 8 }}>
            <PulseWatchLogo size={32} />
            <div>
              <div style={{ fontWeight: 800, fontSize: 14, lineHeight: 1.1 }}>PulseWatch</div>
              <div style={{ fontSize: 10, color: "var(--sidebar-muted)" }}>{workspace?.name}</div>
            </div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <select
              aria-label="Switch UI theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as Theme)}
              className="sb-select"
              style={{ borderRadius: "0.375rem", padding: "0.25rem 0.375rem", fontSize: "0.6875rem", fontWeight: 700, minHeight: "2rem" }}
            >
              {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <button type="button" className="btn btn-sm" style={{ background: "var(--sidebar-card-bg)", borderColor: "var(--sidebar-border)", color: "var(--sidebar-title)", boxShadow: "none" }} onClick={handleLogout} aria-label="Sign out">
              <LogOut size={14} />
            </button>
          </div>
        </header>

        <header className="topbar">
          <div className="row" style={{ gap: 10 }}>
            <span style={{ fontSize: 13.5, fontWeight: 800 }}>{TAB_TITLES[tab]}</span>
            <span className="muted">/</span>
            <span className="muted" style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>{workspace?.slug}</span>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <span className={`pill ${openCount > 0 ? "pill-down" : "pill-up"}`}>
              {openCount > 0 ? <span className="down-dot" /> : <span className="live-dot" />}
              {openCount > 0 ? `${openCount} Active Incident${openCount > 1 ? "s" : ""}` : "All Systems Operational"}
            </span>
          </div>
        </header>

        <main className="main">
          <div className="mobile-extra-nav" role="navigation" aria-label="More pages">
            <button type="button" className={`btn btn-sm ${tab === "analytics" ? "btn-primary" : "btn-sec"}`} onClick={() => switchTab("analytics")}>Analytics</button>
            <button type="button" className={`btn btn-sm ${tab === "logs" ? "btn-primary" : "btn-sec"}`} onClick={() => switchTab("logs")}>Logs</button>
            <button type="button" className={`btn btn-sm ${tab === "maintenance" ? "btn-primary" : "btn-sec"}`} onClick={() => switchTab("maintenance")}>Maintenance</button>
            <button type="button" className={`btn btn-sm ${tab === "settings" ? "btn-primary" : "btn-sec"}`} onClick={() => switchTab("settings")}>Settings</button>
            {workspace && (
              <button
                type="button"
                className={`btn btn-sm ${tab === "status" ? "btn-primary" : "btn-sec"}`}
                onClick={() => {
                  setPublicSlug(workspace.slug);
                  window.history.pushState({}, "", `/status/${workspace.slug}`);
                  setTab("status");
                }}
              >
                Status
              </button>
            )}
          </div>
          {!workspace || !summary ? (
            <div className="card muted" style={{ textAlign: "center", padding: 32 }}>Loading workspace data...</div>
          ) : (
            <>
              {tab === "dashboard" && (
                <DashboardView
                  workspace={workspace}
                  summary={summary}
                  monitors={monitors}
                  incidents={incidents}
                  onRefresh={() => void loadDashboard(activeSlug)}
                  onRunCheck={handleRunCheck}
                  onOpenIncidents={() => setTab("incidents")}
                  onOpenPublicStatus={() => {
                    setPublicSlug(workspace.slug);
                    window.history.pushState({}, "", `/status/${workspace.slug}`);
                    setTab("status");
                  }}
                />
              )}
              {tab === "monitors" && (
                <MonitorsView workspace={workspace} monitors={monitors} onChanged={() => void loadDashboard(activeSlug)} onNotify={notify} />
              )}
              {tab === "incidents" && (
                <IncidentsView workspace={workspace} incidents={incidents} onChanged={() => void loadDashboard(activeSlug)} onNotify={notify} />
              )}
              {tab === "analytics" && <AnalyticsView workspace={workspace} monitors={monitors} />}
              {tab === "logs" && <CheckLogsView monitors={monitors} />}
              {tab === "maintenance" && (
                <MaintenanceView workspace={workspace} monitors={monitors} onChanged={() => void loadDashboard(activeSlug)} onNotify={notify} />
              )}
              {tab === "alerts" && <AlertsView workspace={workspace} onNotify={notify} />}
              {tab === "team" && <TeamView workspace={workspace} onNotify={notify} />}
              {tab === "settings" && (
                <SettingsView
                  workspace={workspace}
                  onUpdated={(nextSlug) => {
                    void loadSession();
                    if (nextSlug) {
                      setActiveSlug(nextSlug);
                      void loadDashboard(nextSlug);
                      switchTab("dashboard");
                    } else {
                      void loadDashboard(activeSlug);
                    }
                  }}
                  onNotify={notify}
                />
              )}
              {tab === "status" && (
                <PublicStatusView
                  slug={publicSlug || workspace.slug}
                  embedded
                  onBack={() => {
                    window.history.pushState({}, "", "/");
                    setPublicSlug(null);
                    setTab("dashboard");
                  }}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav */}
      <nav className="bottom-nav" aria-label="Mobile navigation">
        <div className="bottom-nav-inner">
          <button type="button" className={`bnav-item ${tab === "dashboard" ? "active" : ""}`} onClick={() => switchTab("dashboard")}>
            <LayoutDashboard size={19} /><span>Overview</span>
          </button>
          <button type="button" className={`bnav-item ${tab === "monitors" ? "active" : ""}`} onClick={() => switchTab("monitors")}>
            <Radar size={19} /><span>Monitors</span>
          </button>
          <button type="button" className={`bnav-item ${tab === "incidents" ? "active" : ""}`} onClick={() => switchTab("incidents")}>
            <AlertTriangle size={19} /><span>Incidents</span>
            {openCount > 0 && <span className="bnav-badge">{openCount}</span>}
          </button>
          <button type="button" className={`bnav-item ${tab === "alerts" ? "active" : ""}`} onClick={() => switchTab("alerts")}>
            <Bell size={19} /><span>Alerts</span>
          </button>
          <button type="button" className={`bnav-item ${tab === "team" ? "active" : ""}`} onClick={() => switchTab("team")}>
            <Users size={19} /><span>Team</span>
          </button>
        </div>
      </nav>

      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}
