import { useMemo, useState } from "react";
import type { MonitorItem } from "../../shared/types";

interface CheckLogsViewProps {
  monitors: MonitorItem[];
}

export function CheckLogsView({ monitors }: CheckLogsViewProps) {
  const [filter, setFilter] = useState<"all" | "ok" | "fail">("all");
  const [monitorId, setMonitorId] = useState<string>("all");

  const rows = useMemo(() => {
    const all = monitors.flatMap((m) =>
      m.recentChecks.map((ch) => ({
        ...ch,
        monitorName: m.name,
        monitorUrl: m.url,
      })),
    );
    return all
      .filter((r) => (monitorId === "all" ? true : r.monitorId === Number(monitorId)))
      .filter((r) => (filter === "all" ? true : filter === "ok" ? r.ok : !r.ok))
      .sort((a, b) => b.checkedAt - a.checkedAt);
  }, [monitors, filter, monitorId]);

  const failCount = rows.filter((r) => !r.ok).length;

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h1 className="page-title">Edge Check Logs</h1>
          <div className="muted">
            Inspect raw HTTP check results across all monitors ({rows.length} shown · {failCount} failed)
          </div>
        </div>
        <div className="row wrap" style={{ gap: "0.5rem" }}>
          <select
            aria-label="Filter by monitor"
            className="select"
            style={{ width: "auto", minHeight: "2.25rem", fontSize: "0.8rem" }}
            value={monitorId}
            onChange={(e) => setMonitorId(e.target.value)}
          >
            <option value="all">All Monitors</option>
            {monitors.map((m) => (
              <option key={m.id} value={String(m.id)}>{m.name}</option>
            ))}
          </select>
          {(["all", "ok", "fail"] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`btn btn-sm ${filter === k ? "btn-primary" : "btn-sec"}`}
              onClick={() => setFilter(k)}
            >
              {k === "all" ? "All" : k === "ok" ? "Healthy" : "Failed"}
            </button>
          ))}
        </div>
      </div>

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Monitor</th>
              <th>Result</th>
              <th>HTTP</th>
              <th>Latency</th>
              <th>Region</th>
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="muted" style={{ textAlign: "center", padding: "1.5rem" }}>
                  No check logs match this filter.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={`${r.monitorId}-${r.id}`}>
                  <td className="tabular muted" style={{ fontFamily: "var(--font-mono)", fontSize: "0.72rem", whiteSpace: "nowrap" }}>
                    {new Date(r.checkedAt).toLocaleTimeString()}
                  </td>
                  <td><strong>{r.monitorName}</strong></td>
                  <td>
                    <span className={`pill ${r.ok ? "pill-up" : "pill-down"}`}>
                      {r.ok ? "PASS" : "FAIL"}
                    </span>
                  </td>
                  <td className="tabular" style={{ fontFamily: "var(--font-mono)" }}>{r.statusCode ?? "—"}</td>
                  <td className="tabular" style={{ fontFamily: "var(--font-mono)" }}>{r.latencyMs} ms</td>
                  <td><span className="pill pill-slate">{r.region}</span></td>
                  <td className="muted" style={{ fontSize: "0.75rem" }}>{r.errorReason ?? "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
