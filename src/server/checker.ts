import { computeMonitorTransition, formatDuration } from "../shared/engine";
import { validateMonitorUrl } from "../shared/ssrf";
import { hmacSha256Hex } from "./auth";
import type { MonitorRow } from "./types";

interface AlertChannelRow {
  id: number;
  name: string;
  type: "slack" | "discord" | "webhook";
  target_url: string;
  signing_secret: string;
  cooldown_sec: number;
  enabled: number;
  last_alert_at: number | null;
}

export interface CheckExecutionSummary {
  monitorId: number;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  errorReason: string | null;
  previousState: MonitorRow["state"];
  nextState: MonitorRow["state"];
  event: string;
  incidentId?: number | null;
}

export async function dispatchWorkspaceAlerts(
  db: D1Database,
  workspaceId: number,
  incidentId: number | null,
  eventType: "incident.opened" | "incident.resolved" | "test.ping",
  payload: Record<string, unknown>,
  bypassCooldown = false,
  onlyChannelId?: number,
): Promise<Array<{ channelId: number; ok: boolean; statusCode: number | null; error: string | null }>> {
  const now = Date.now();
  const query = onlyChannelId
    ? db.prepare("SELECT * FROM alert_channels WHERE workspace_id = ? AND id = ?").bind(workspaceId, onlyChannelId)
    : db.prepare("SELECT * FROM alert_channels WHERE workspace_id = ? AND enabled = 1").bind(workspaceId);
  const { results: channels } = await query.all<AlertChannelRow>();
  const outcomes = [];

  for (const ch of channels) {
    if (!bypassCooldown && ch.last_alert_at && now - ch.last_alert_at < ch.cooldown_sec * 1000) {
      continue;
    }

    const urlCheck = validateMonitorUrl(ch.target_url);
    if (!urlCheck.ok) {
      await db
        .prepare(
          "INSERT INTO alert_deliveries (channel_id, incident_id, event_type, status_code, ok, error_message, created_at) VALUES (?, ?, ?, NULL, 0, ?, ?)",
        )
        .bind(ch.id, incidentId, eventType, urlCheck.reason ?? "Invalid target URL", now)
        .run();
      outcomes.push({ channelId: ch.id, ok: false, statusCode: null, error: urlCheck.reason ?? "Invalid URL" });
      continue;
    }

    const title = String(payload.title ?? eventType);
    const bodyObj =
      ch.type === "slack"
        ? { text: `[PulseWatch] ${title}\n${String(payload.summary ?? "")}` }
        : ch.type === "discord"
          ? { content: `**[PulseWatch] ${title}**\n${String(payload.summary ?? "")}` }
          : { event: eventType, timestamp: now, data: payload };

    const bodyStr = JSON.stringify(bodyObj);
    const tsSec = Math.floor(now / 1000);
    const signature = await hmacSha256Hex(ch.signing_secret, `${tsSec}.${bodyStr}`);

    let statusCode: number | null = null;
    let ok = false;
    let errMsg: string | null = null;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(urlCheck.normalizedUrl!, {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "PulseWatch-Webhook/1.0",
          "X-PulseWatch-Event": eventType,
          "X-PulseWatch-Signature": `t=${tsSec},v1=${signature}`,
        },
        body: bodyStr,
        signal: controller.signal,
      });
      clearTimeout(timer);
      statusCode = res.status;
      ok = res.status >= 200 && res.status < 300;
      if (!ok) errMsg = `HTTP ${res.status}`;
    } catch (e) {
      errMsg = e instanceof Error ? e.message : "Delivery failed";
    }

    await db
      .prepare(
        "INSERT INTO alert_deliveries (channel_id, incident_id, event_type, status_code, ok, error_message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(ch.id, incidentId, eventType, statusCode, ok ? 1 : 0, errMsg, now)
      .run();

    if (ok) {
      await db.prepare("UPDATE alert_channels SET last_alert_at = ? WHERE id = ?").bind(now, ch.id).run();
    }
    outcomes.push({ channelId: ch.id, ok, statusCode, error: errMsg });
  }

  return outcomes;
}

export async function runSingleMonitorCheck(
  db: D1Database,
  monitor: MonitorRow,
  simulate?: "fail" | "pass",
): Promise<CheckExecutionSummary> {
  const now = Date.now();
  const inMaintenance = Boolean(monitor.maintenance_until && monitor.maintenance_until > now);
  const isPaused = monitor.is_paused === 1;

  if (isPaused || inMaintenance) {
    const nextState = isPaused ? "PAUSED" : "MAINTENANCE";
    await db
      .prepare("UPDATE monitors SET state = ?, next_check_at = ? WHERE id = ?")
      .bind(nextState, now + monitor.interval_sec * 1000, monitor.id)
      .run();
    return {
      monitorId: monitor.id,
      ok: true,
      statusCode: null,
      latencyMs: 0,
      errorReason: null,
      previousState: monitor.state,
      nextState,
      event: "none",
    };
  }

  let ok = false;
  let statusCode: number | null = null;
  let latencyMs = 0;
  let errorReason: string | null = null;

  if (simulate === "fail") {
    ok = false;
    statusCode = 502;
    latencyMs = 410 + Math.floor(Math.random() * 140);
    errorReason = "Simulated HTTP 502 Bad Gateway";
  } else if (simulate === "pass") {
    ok = true;
    statusCode = monitor.expected_status;
    latencyMs = 75 + Math.floor(Math.random() * 90);
    errorReason = null;
  } else {
    const urlCheck = validateMonitorUrl(monitor.url);
    if (!urlCheck.ok) {
      ok = false;
      errorReason = urlCheck.reason ?? "Blocked URL";
    } else {
      const start = Date.now();
      let customHeaders: Record<string, string> = {};
      try {
        const parsed = JSON.parse(monitor.headers_json) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string") customHeaders[k] = v;
        }
      } catch {
        customHeaders = {};
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.min(monitor.timeout_ms, 10_000));
        const res = await fetch(urlCheck.normalizedUrl!, {
          method: monitor.method,
          redirect: "manual",
          headers: { "User-Agent": "PulseWatch-EdgeMonitor/1.0", ...customHeaders },
          signal: controller.signal,
        });
        clearTimeout(timer);
        latencyMs = Math.max(1, Date.now() - start);
        statusCode = res.status;

        if (statusCode !== monitor.expected_status) {
          ok = false;
          errorReason = `Expected HTTP ${monitor.expected_status}, got ${statusCode}`;
        } else if (monitor.keyword && monitor.method !== "HEAD") {
          const text = (await res.text()).slice(0, 65_536);
          if (!text.includes(monitor.keyword)) {
            ok = false;
            errorReason = `Keyword "${monitor.keyword}" not found in response`;
          } else {
            ok = true;
          }
        } else {
          ok = true;
        }
      } catch (e) {
        latencyMs = Math.max(1, Date.now() - start);
        ok = false;
        errorReason = e instanceof Error ? e.message : "Network error / timeout";
      }
    }
  }

  const transition = computeMonitorTransition({
    currentState: monitor.state,
    consecFails: monitor.consec_fails,
    checkOk: ok,
    isPaused: false,
    inMaintenance: false,
  });

  await db
    .prepare(
      "INSERT INTO check_results (monitor_id, status_code, latency_ms, ok, error_reason, region, checked_at) VALUES (?, ?, ?, ?, ?, 'EDGE', ?)",
    )
    .bind(monitor.id, statusCode, latencyMs, ok ? 1 : 0, errorReason, now)
    .run();

  // Update daily rollup row
  const day = new Date(now).toISOString().slice(0, 10);
  const existingRollup = await db
    .prepare("SELECT total_checks, up_checks, avg_latency_ms, p95_latency_ms FROM daily_rollups WHERE monitor_id = ? AND day = ?")
    .bind(monitor.id, day)
    .first<{ total_checks: number; up_checks: number; avg_latency_ms: number; p95_latency_ms: number }>();

  if (existingRollup) {
    const total = existingRollup.total_checks + 1;
    const up = existingRollup.up_checks + (ok ? 1 : 0);
    const avg = Math.round((existingRollup.avg_latency_ms * existingRollup.total_checks + latencyMs) / total);
    const p95 = Math.max(existingRollup.p95_latency_ms, latencyMs);
    await db
      .prepare(
        "UPDATE daily_rollups SET total_checks = ?, up_checks = ?, avg_latency_ms = ?, p95_latency_ms = ? WHERE monitor_id = ? AND day = ?",
      )
      .bind(total, up, avg, p95, monitor.id, day)
      .run();
  } else {
    await db
      .prepare(
        "INSERT INTO daily_rollups (monitor_id, day, total_checks, up_checks, avg_latency_ms, p95_latency_ms) VALUES (?, ?, 1, ?, ?, ?)",
      )
      .bind(monitor.id, day, ok ? 1 : 0, latencyMs, latencyMs)
      .run();
  }

  const nextCheckAt = now + (transition.nextState === "SOFT_FAIL" ? 15_000 : monitor.interval_sec * 1000);
  await db
    .prepare(
      `UPDATE monitors
       SET state = ?, consec_fails = ?, last_status_code = ?, last_latency_ms = ?, last_error = ?, last_checked_at = ?, next_check_at = ?
       WHERE id = ?`,
    )
    .bind(transition.nextState, transition.nextConsecFails, statusCode, latencyMs, errorReason, now, nextCheckAt, monitor.id)
    .run();

  let incidentId: number | null = null;
  if (transition.event === "open_incident") {
    const countRow = await db
      .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE workspace_id = ?")
      .bind(monitor.workspace_id)
      .first<{ cnt: number }>();
    const code = `INC-${1043 + (countRow?.cnt ?? 0)}`;
    const title = `${monitor.name}: ${errorReason ?? "Service unreachable"}`;
    const ins = await db
      .prepare(
        "INSERT INTO incidents (workspace_id, monitor_id, code, title, severity, status, started_at) VALUES (?, ?, ?, ?, 'major', 'investigating', ?)",
      )
      .bind(monitor.workspace_id, monitor.id, code, title, now)
      .run();
    incidentId = Number(ins.meta.last_row_id);
    await db
      .prepare(
        "INSERT INTO incident_updates (incident_id, user_id, author_name, status, message, created_at) VALUES (?, NULL, 'PulseWatch Engine', 'investigating', ?, ?)",
      )
      .bind(incidentId, `Confirmed DOWN after 2 consecutive failed checks (${errorReason ?? "error"}).`, now)
      .run();

    // Only dispatch outbound network alerts when not running a local synthetic demo unless configured
    if (!simulate) {
      await dispatchWorkspaceAlerts(db, monitor.workspace_id, incidentId, "incident.opened", {
        code,
        title,
        monitor: monitor.name,
        url: monitor.url,
        summary: `Monitor ${monitor.name} is DOWN (${errorReason ?? "error"}). Incident ${code} opened.`,
      });
    }
  } else if (transition.event === "resolve_incident") {
    const openInc = await db
      .prepare(
        "SELECT id, code, title, started_at FROM incidents WHERE monitor_id = ? AND status != 'resolved' ORDER BY started_at DESC LIMIT 1",
      )
      .bind(monitor.id)
      .first<{ id: number; code: string; title: string; started_at: number }>();
    if (openInc) {
      incidentId = openInc.id;
      const dur = formatDuration(Math.floor((now - openInc.started_at) / 1000));
      await db
        .prepare("UPDATE incidents SET status = 'resolved', resolved_at = ? WHERE id = ?")
        .bind(now, openInc.id)
        .run();
      await db
        .prepare(
          "INSERT INTO incident_updates (incident_id, user_id, author_name, status, message, created_at) VALUES (?, NULL, 'PulseWatch Engine', 'resolved', ?, ?)",
        )
        .bind(openInc.id, `Check recovered (HTTP ${statusCode ?? 200}, ${latencyMs}ms). Total downtime: ${dur}.`, now)
        .run();
      if (!simulate) {
        await dispatchWorkspaceAlerts(db, monitor.workspace_id, openInc.id, "incident.resolved", {
          code: openInc.code,
          title: `Resolved: ${openInc.title}`,
          monitor: monitor.name,
          duration: dur,
          summary: `Monitor ${monitor.name} recovered after ${dur}.`,
        });
      }
    }
  }

  return {
    monitorId: monitor.id,
    ok,
    statusCode,
    latencyMs,
    errorReason,
    previousState: monitor.state,
    nextState: transition.nextState,
    event: transition.event,
    incidentId,
  };
}

export async function runDueChecks(db: D1Database): Promise<number> {
  const now = Date.now();
  const { results } = await db
    .prepare("SELECT * FROM monitors WHERE is_paused = 0 AND next_check_at <= ? ORDER BY next_check_at ASC LIMIT 20")
    .bind(now)
    .all<MonitorRow>();

  for (const m of results) {
    await runSingleMonitorCheck(db, m);
  }
  return results.length;
}
