import { Hono } from "hono";
import { computeRollupUptime, computeUptimePct, generatePostmortemMarkdown, percentile } from "../shared/engine";
import { validateMonitorUrl } from "../shared/ssrf";
import type {
  AlertChannelItem,
  ApiKeyItem,
  AuditLogItem,
  CheckResultItem,
  DailyRollup,
  DashboardSummary,
  IncidentItem,
  IncidentSeverity,
  IncidentStatus,
  IncidentUpdateItem,
  MonitorItem,
  PublicStatusPayload,
  WorkspaceMemberItem,
  WorkspaceMembership,
  WorkspaceRole,
} from "../shared/types";
import {
  attachAuth,
  bytesToHex,
  createSession,
  destroySession,
  hashPassword,
  requireWorkspaceRole,
  sha256Hex,
  verifyPassword,
  writeAuditLog,
} from "./auth";
import { dispatchWorkspaceAlerts, runDueChecks, runSingleMonitorCheck } from "./checker";
import { generateSixDigitOtp, getOtpDeliveryMode, maskEmail, sendLoginOtpEmail } from "./mailer";
import {
  checkRateLimit,
  checkSignupLimit,
  clearAuthFailures,
  csrfOriginGuard,
  getClientIp,
  recordAuthFailure,
  securityHeaders,
  validatePasswordStrength,
} from "./security";
import type { AppEnv, Env, MonitorRow, UserRow, WorkspaceMemberCheckRow } from "./types";

const app = new Hono<AppEnv>();

app.use("*", securityHeaders);
app.use("/api/*", csrfOriginGuard);
app.use("/api/*", attachAuth);

app.onError((err, c) => {
  console.error(JSON.stringify({ level: "error", path: c.req.path, method: c.req.method, error: err.message }));
  return c.json({ error: "Internal server error." }, 500);
});

app.get("/api/health", (c) => c.json({ ok: true, service: "pulsewatch", timestamp: Date.now() }));

// ---------------------------------------------------------------------------
// Data loading helpers
// ---------------------------------------------------------------------------

async function loadMonitorItems(db: D1Database, workspaceId: number): Promise<MonitorItem[]> {
  const { results: monitors } = await db
    .prepare("SELECT * FROM monitors WHERE workspace_id = ? ORDER BY id ASC")
    .bind(workspaceId)
    .all<MonitorRow>();

  if (monitors.length === 0) return [];

  const ids = monitors.map((m) => m.id);
  const ph = ids.map(() => "?").join(",");

  const [rollupsRes, checksRes] = await Promise.all([
    db
      .prepare(
        `SELECT monitor_id, day, total_checks, up_checks, avg_latency_ms, p95_latency_ms
         FROM daily_rollups
         WHERE monitor_id IN (${ph})
         ORDER BY day ASC`,
      )
      .bind(...ids)
      .all<{
        monitor_id: number;
        day: string;
        total_checks: number;
        up_checks: number;
        avg_latency_ms: number;
        p95_latency_ms: number;
      }>(),
    db
      .prepare(
        `SELECT id, monitor_id, status_code, latency_ms, ok, error_reason, region, checked_at
         FROM check_results
         WHERE monitor_id IN (${ph})
         ORDER BY checked_at DESC
         LIMIT 200`,
      )
      .bind(...ids)
      .all<{
        id: number;
        monitor_id: number;
        status_code: number | null;
        latency_ms: number;
        ok: number;
        error_reason: string | null;
        region: string;
        checked_at: number;
      }>(),
  ]);

  const rollupsByMon = new Map<number, DailyRollup[]>();
  for (const r of rollupsRes.results) {
    const arr = rollupsByMon.get(r.monitor_id) ?? [];
    arr.push({
      day: r.day,
      totalChecks: r.total_checks,
      upChecks: r.up_checks,
      avgLatencyMs: r.avg_latency_ms,
      p95LatencyMs: r.p95_latency_ms,
      uptimePct: computeUptimePct(r.total_checks, r.up_checks),
    });
    rollupsByMon.set(r.monitor_id, arr);
  }

  const checksByMon = new Map<number, CheckResultItem[]>();
  for (const ch of checksRes.results) {
    const arr = checksByMon.get(ch.monitor_id) ?? [];
    if (arr.length < 25) {
      arr.push({
        id: ch.id,
        monitorId: ch.monitor_id,
        statusCode: ch.status_code,
        latencyMs: ch.latency_ms,
        ok: ch.ok === 1,
        errorReason: ch.error_reason,
        region: ch.region,
        checkedAt: ch.checked_at,
      });
      checksByMon.set(ch.monitor_id, arr);
    }
  }

  return monitors.map((m) => {
    const rollups = (rollupsByMon.get(m.id) ?? []).slice(-90);
    const recentChecks = checksByMon.get(m.id) ?? [];
    const latValues = recentChecks.map((c) => c.latencyMs);
    let headers: Record<string, string> = {};
    try {
      headers = JSON.parse(m.headers_json) as Record<string, string>;
    } catch {
      headers = {};
    }
    return {
      id: m.id,
      workspaceId: m.workspace_id,
      name: m.name,
      url: m.url,
      method: m.method,
      headers,
      intervalSec: m.interval_sec,
      timeoutMs: m.timeout_ms,
      expectedStatus: m.expected_status,
      keyword: m.keyword,
      isPaused: m.is_paused === 1,
      maintenanceUntil: m.maintenance_until,
      maintenanceNote: m.maintenance_note,
      state: m.state,
      consecFails: m.consec_fails,
      lastStatusCode: m.last_status_code,
      lastLatencyMs: m.last_latency_ms,
      lastError: m.last_error,
      lastCheckedAt: m.last_checked_at,
      nextCheckAt: m.next_check_at,
      showOnStatus: m.show_on_status === 1,
      uptime30d: computeRollupUptime(rollups.slice(-30)),
      uptime90d: computeRollupUptime(rollups),
      p50LatencyMs: percentile(latValues, 50),
      p95LatencyMs: percentile(latValues, 95),
      p99LatencyMs: percentile(latValues, 99),
      rollups,
      recentChecks,
    };
  });
}

async function loadIncidents(db: D1Database, workspaceId: number): Promise<IncidentItem[]> {
  const { results: rows } = await db
    .prepare(
      `SELECT i.*, m.name AS monitor_name, m.url AS monitor_url
       FROM incidents i
       JOIN monitors m ON m.id = i.monitor_id
       WHERE i.workspace_id = ?
       ORDER BY i.started_at DESC
       LIMIT 40`,
    )
    .bind(workspaceId)
    .all<{
      id: number;
      workspace_id: number;
      monitor_id: number;
      monitor_name: string;
      monitor_url: string;
      code: string;
      title: string;
      severity: IncidentSeverity;
      status: IncidentStatus;
      started_at: number;
      acknowledged_at: number | null;
      resolved_at: number | null;
      root_cause: string | null;
      postmortem_md: string | null;
    }>();

  if (rows.length === 0) return [];
  const ph = rows.map(() => "?").join(",");
  const { results: updates } = await db
    .prepare(
      `SELECT id, incident_id, author_name, status, message, created_at
       FROM incident_updates
       WHERE incident_id IN (${ph})
       ORDER BY created_at DESC`,
    )
    .bind(...rows.map((r) => r.id))
    .all<{
      id: number;
      incident_id: number;
      author_name: string;
      status: IncidentStatus;
      message: string;
      created_at: number;
    }>();

  const updByInc = new Map<number, IncidentUpdateItem[]>();
  for (const u of updates) {
    const arr = updByInc.get(u.incident_id) ?? [];
    arr.push({
      id: u.id,
      incidentId: u.incident_id,
      authorName: u.author_name,
      status: u.status,
      message: u.message,
      createdAt: u.created_at,
    });
    updByInc.set(u.incident_id, arr);
  }

  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    monitorId: r.monitor_id,
    monitorName: r.monitor_name,
    monitorUrl: r.monitor_url,
    code: r.code,
    title: r.title,
    severity: r.severity,
    status: r.status,
    startedAt: r.started_at,
    acknowledgedAt: r.acknowledged_at,
    resolvedAt: r.resolved_at,
    durationSec: Math.max(0, Math.floor(((r.resolved_at ?? now) - r.started_at) / 1000)),
    rootCause: r.root_cause,
    postmortemMd: r.postmortem_md,
    updates: updByInc.get(r.id) ?? [],
  }));
}

// ---------------------------------------------------------------------------
// Auth & Workspaces
// ---------------------------------------------------------------------------

app.get("/api/auth/me", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ user: null, workspaces: [] });
  const { results } = await c.env.DB.prepare(
    `SELECT w.*, wm.role
     FROM workspaces w
     JOIN workspace_members wm ON wm.workspace_id = w.id
     WHERE wm.user_id = ?
     ORDER BY w.id ASC`,
  )
    .bind(user.id)
    .all<WorkspaceMemberCheckRow>();

  const workspaces: WorkspaceMembership[] = results.map((w) => ({
    id: w.id,
    name: w.name,
    slug: w.slug,
    plan: w.plan,
    statusPageTitle: w.status_page_title,
    statusPagePublic: w.status_page_public === 1,
    role: w.role,
    createdAt: w.created_at,
  }));
  return c.json({ user, workspaces });
});

app.post("/api/auth/register", async (c) => {
  const otpMode = getOtpDeliveryMode(c.env);
  if (otpMode === "none") {
    return c.json(
      { error: "Email verification is required before creating an account. Configure BREVO_API_KEY or RESEND_API_KEY in Worker secrets." },
      503,
    );
  }

  const body = await c.req
    .json<{ name?: string; email?: string; password?: string; workspaceName?: string }>()
    .catch(() => null);
  const name = body?.name?.trim() ?? "";
  const email = body?.email?.trim().toLowerCase() ?? "";
  const password = body?.password ?? "";
  const wsName = body?.workspaceName?.trim() || `${name.split(" ")[0] || "My"}'s Workspace`;

  if (name.length < 2) return c.json({ error: "Name must be at least 2 characters." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "Valid email is required." }, 400);
  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.ok) return c.json({ error: pwCheck.reason ?? "Weak password." }, 400);

  const ip = getClientIp(c);
  const signupLimit = await checkSignupLimit(c.env.DB, ip);
  if (signupLimit.blocked) {
    return c.json(
      { error: "Too many signups from this network. Please try again later.", retryAfterSeconds: signupLimit.retryAfterSeconds },
      429,
    );
  }

  const exists = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (exists) return c.json({ error: "Email is already registered." }, 409);

  const now = Date.now();
  await c.env.DB.prepare("DELETE FROM pending_signups WHERE expires_at < ?").bind(now).run();

  // Do NOT save email or password in users/workspaces until OTP verification succeeds.
  const code = generateSixDigitOtp();
  const challengeId = bytesToHex(crypto.getRandomValues(new Uint8Array(18)));
  const codeHash = await sha256Hex(`${challengeId}:${code}`);
  const expiresAt = now + 10 * 60 * 1000;
  const userAgent = (c.req.header("user-agent") ?? "").slice(0, 180);

  if (otpMode === "brevo" || otpMode === "resend") {
    const sent = await sendLoginOtpEmail(c.env, email, name, code);
    if (!sent.ok) {
      // Provider rejected delivery: nothing is written to the database at all.
      return c.json({ error: sent.error || "Could not send verification email." }, 502);
    }
  }

  const { saltHex, hashHex } = await hashPassword(password);
  await c.env.DB.prepare("DELETE FROM pending_signups WHERE email = ?").bind(email).run();
  await c.env.DB.prepare(
    `INSERT INTO pending_signups (challenge_id, name, email, password_hash, password_salt, workspace_name, code_hash, attempts, expires_at, user_agent, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
  )
    .bind(challengeId, name, email, hashHex, saltHex, wsName, codeHash, expiresAt, userAgent, ip, now)
    .run();

  if (otpMode === "brevo" || otpMode === "resend") {
    return c.json(
      {
        requiresOtp: true,
        challengeId,
        maskedEmail: maskEmail(email),
        expiresInSeconds: 600,
        deliveryMode: otpMode,
      },
      201,
    );
  }

  return c.json(
    {
      requiresOtp: true,
      challengeId,
      maskedEmail: maskEmail(email),
      expiresInSeconds: 600,
      deliveryMode: "preview",
      previewCode: code,
    },
    201,
  );
});

app.post("/api/auth/login", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>().catch(() => null);
  const email = body?.email?.trim().toLowerCase() ?? "";
  const password = body?.password ?? "";
  const ip = getClientIp(c);
  const rateKey = `login:${email}:${ip}`;

  const lock = await checkRateLimit(c.env.DB, rateKey);
  if (lock.blocked) {
    return c.json(
      {
        error: `Too many failed login attempts. Locked for ${Math.ceil(lock.retryAfterSeconds / 60)} min.`,
        retryAfterSeconds: lock.retryAfterSeconds,
      },
      429,
    );
  }

  const userRow = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>();
  if (!userRow || !(await verifyPassword(password, userRow.password_salt, userRow.password_hash))) {
    const rec = await recordAuthFailure(c.env.DB, rateKey);
    if (rec.locked) {
      return c.json(
        { error: "Too many failed attempts. Account temporarily locked for 15 minutes.", retryAfterSeconds: rec.retryAfterSeconds },
        429,
      );
    }
    return c.json({ error: "Invalid email or password." }, 401);
  }

  await clearAuthFailures(c.env.DB, rateKey);

  // Fail-closed: NEVER issue a session cookie without email OTP verification.
  const otpMode = getOtpDeliveryMode(c.env);
  if (otpMode === "none") {
    return c.json(
      { error: "Email verification is required before signing in. Configure BREVO_API_KEY or RESEND_API_KEY in Cloudflare Worker secrets." },
      503,
    );
  }

  const code = generateSixDigitOtp();
  const challengeId = bytesToHex(crypto.getRandomValues(new Uint8Array(18)));
  const codeHash = await sha256Hex(`${challengeId}:${code}`);
  const now = Date.now();
  const expiresAt = now + 10 * 60 * 1000;

  if (otpMode === "brevo" || otpMode === "resend") {
    const sent = await sendLoginOtpEmail(c.env, userRow.email, userRow.name, code);
    if (!sent.ok) {
      return c.json({ error: sent.error || "Could not send verification email." }, 502);
    }
    await c.env.DB.prepare(
      `INSERT INTO email_otps (challenge_id, user_id, email, code_hash, attempts, expires_at, user_agent, ip_address, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    )
      .bind(challengeId, userRow.id, userRow.email, codeHash, expiresAt, (c.req.header("user-agent") ?? "").slice(0, 180), ip, now)
      .run();
    return c.json({
      requiresOtp: true,
      challengeId,
      maskedEmail: maskEmail(userRow.email),
      expiresInSeconds: 600,
      deliveryMode: otpMode,
    });
  }

  // Explicit local dev preview mode only (OTP_PREVIEW_MODE=true)
  await c.env.DB.prepare(
    `INSERT INTO email_otps (challenge_id, user_id, email, code_hash, attempts, expires_at, user_agent, ip_address, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
  )
    .bind(challengeId, userRow.id, userRow.email, codeHash, expiresAt, (c.req.header("user-agent") ?? "").slice(0, 180), ip, now)
    .run();
  return c.json({
    requiresOtp: true,
    challengeId,
    maskedEmail: maskEmail(userRow.email),
    expiresInSeconds: 600,
    deliveryMode: "preview",
    previewCode: code,
  });
});

app.post("/api/auth/verify-otp", async (c) => {
  const body = await c.req.json<{ challengeId?: string; code?: string }>().catch(() => null);
  const challengeId = body?.challengeId?.trim() ?? "";
  const code = (body?.code ?? "").replace(/\D/g, "");

  if (challengeId.length < 16 || code.length !== 6) {
    return c.json({ error: "Enter the 6-digit verification code." }, 400);
  }

  const now = Date.now();
  await c.env.DB.prepare("DELETE FROM pending_signups WHERE expires_at < ?").bind(now).run();

  const otpRow = await c.env.DB.prepare("SELECT * FROM email_otps WHERE challenge_id = ?")
    .bind(challengeId)
    .first<{
      id: number;
      user_id: number;
      email: string;
      code_hash: string;
      attempts: number;
      expires_at: number;
      consumed_at: number | null;
      user_agent: string | null;
      ip_address: string | null;
    }>();

  if (otpRow) {
    if (otpRow.consumed_at) {
      return c.json({ error: "Invalid or already used verification challenge." }, 400);
    }
    if (now > otpRow.expires_at) {
      return c.json({ error: "Verification code expired. Please sign in again." }, 410);
    }
    if (otpRow.attempts >= 5) {
      return c.json({ error: "Too many incorrect codes. Please sign in again." }, 429);
    }

    const expectedHash = await sha256Hex(`${challengeId}:${code}`);
    if (expectedHash !== otpRow.code_hash) {
      await c.env.DB.prepare("UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?").bind(otpRow.id).run();
      const left = Math.max(0, 4 - otpRow.attempts);
      return c.json({ error: `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} remaining.` }, 401);
    }

    await c.env.DB.prepare("UPDATE email_otps SET consumed_at = ? WHERE id = ?").bind(now, otpRow.id).run();
    const userRow = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(otpRow.user_id).first<UserRow>();
    if (!userRow) return c.json({ error: "Account not found." }, 404);

    await createSession(c.env.DB, userRow.id, c, {
      userAgent: otpRow.user_agent || c.req.header("user-agent"),
      ipAddress: otpRow.ip_address || getClientIp(c),
    });
    return c.json({
      user: { id: userRow.id, name: userRow.name, email: userRow.email, createdAt: userRow.created_at },
    });
  }

  // Pending signup verification: account is ONLY saved in users/workspaces right here after OTP succeeds.
  const pending = await c.env.DB.prepare("SELECT * FROM pending_signups WHERE challenge_id = ?")
    .bind(challengeId)
    .first<{
      challenge_id: string;
      name: string;
      email: string;
      password_hash: string;
      password_salt: string;
      workspace_name: string;
      code_hash: string;
      attempts: number;
      expires_at: number;
      user_agent: string | null;
      ip_address: string | null;
    }>();

  if (!pending) {
    return c.json({ error: "Invalid or already used verification challenge." }, 400);
  }
  if (now > pending.expires_at) {
    await c.env.DB.prepare("DELETE FROM pending_signups WHERE challenge_id = ?").bind(challengeId).run();
    return c.json({ error: "Verification code expired. Please sign up again." }, 410);
  }
  if (pending.attempts >= 5) {
    await c.env.DB.prepare("DELETE FROM pending_signups WHERE challenge_id = ?").bind(challengeId).run();
    return c.json({ error: "Too many incorrect codes. Please sign up again." }, 429);
  }

  const expectedHash = await sha256Hex(`${challengeId}:${code}`);
  if (expectedHash !== pending.code_hash) {
    await c.env.DB.prepare("UPDATE pending_signups SET attempts = attempts + 1 WHERE challenge_id = ?").bind(challengeId).run();
    const left = Math.max(0, 4 - pending.attempts);
    return c.json({ error: `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} remaining.` }, 401);
  }

  const alreadyExists = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(pending.email).first();
  if (alreadyExists) {
    await c.env.DB.prepare("DELETE FROM pending_signups WHERE email = ?").bind(pending.email).run();
    return c.json({ error: "Email is already registered." }, 409);
  }

  const uIns = await c.env.DB.prepare(
    "INSERT INTO users (name, email, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(pending.name, pending.email, pending.password_hash, pending.password_salt, now)
    .run();
  const userId = Number(uIns.meta.last_row_id);

  const baseSlug =
    pending.workspace_name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "workspace";
  const slug = `${baseSlug}-${userId}`;
  const wIns = await c.env.DB.prepare(
    "INSERT INTO workspaces (name, slug, plan, status_page_title, status_page_public, created_at) VALUES (?, ?, 'free', ?, 1, ?)",
  )
    .bind(pending.workspace_name, slug, `${pending.workspace_name} Status`, now)
    .run();
  const wsId = Number(wIns.meta.last_row_id);

  await c.env.DB.prepare("INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)")
    .bind(wsId, userId, now)
    .run();
  await writeAuditLog(c.env.DB, wsId, userId, pending.name, "workspace.created", `Created workspace ${pending.workspace_name}`);
  await c.env.DB.prepare("DELETE FROM pending_signups WHERE email = ?").bind(pending.email).run();

  await createSession(c.env.DB, userId, c, {
    userAgent: pending.user_agent || c.req.header("user-agent"),
    ipAddress: pending.ip_address || getClientIp(c),
  });
  return c.json({
    user: { id: userId, name: pending.name, email: pending.email, createdAt: now },
  });
});

app.post("/api/auth/resend-otp", async (c) => {
  const body = await c.req.json<{ challengeId?: string }>().catch(() => null);
  const challengeId = body?.challengeId?.trim() ?? "";
  if (challengeId.length < 16) return c.json({ error: "Invalid challenge." }, 400);

  const now = Date.now();
  const otpMode = getOtpDeliveryMode(c.env);
  if (otpMode === "none") return c.json({ error: "Email OTP is not enabled." }, 400);

  const otpRow = await c.env.DB.prepare("SELECT * FROM email_otps WHERE challenge_id = ?")
    .bind(challengeId)
    .first<{
      id: number;
      user_id: number;
      email: string;
      consumed_at: number | null;
      created_at: number;
    }>();

  if (otpRow) {
    if (otpRow.consumed_at) {
      return c.json({ error: "Challenge is no longer active." }, 400);
    }
    const elapsedSec = Math.floor((now - otpRow.created_at) / 1000);
    if (elapsedSec < 60) {
      return c.json({ error: `Please wait ${60 - elapsedSec}s before resending.`, retryAfterSeconds: 60 - elapsedSec }, 429);
    }
    const userRow = await c.env.DB.prepare("SELECT name, email FROM users WHERE id = ?")
      .bind(otpRow.user_id)
      .first<{ name: string; email: string }>();
    if (!userRow) return c.json({ error: "Account not found." }, 404);

    const newCode = generateSixDigitOtp();
    const newHash = await sha256Hex(`${challengeId}:${newCode}`);
    if (otpMode === "brevo" || otpMode === "resend") {
      const sent = await sendLoginOtpEmail(c.env, userRow.email, userRow.name, newCode);
      if (!sent.ok) return c.json({ error: sent.error || "Could not resend email." }, 502);
      await c.env.DB.prepare(
        "UPDATE email_otps SET code_hash = ?, attempts = 0, expires_at = ?, created_at = ? WHERE id = ?",
      )
        .bind(newHash, now + 10 * 60 * 1000, now, otpRow.id)
        .run();
      return c.json({ ok: true, maskedEmail: maskEmail(userRow.email), deliveryMode: otpMode });
    }

    await c.env.DB.prepare(
      "UPDATE email_otps SET code_hash = ?, attempts = 0, expires_at = ?, created_at = ? WHERE id = ?",
    )
      .bind(newHash, now + 10 * 60 * 1000, now, otpRow.id)
      .run();
    return c.json({ ok: true, maskedEmail: maskEmail(userRow.email), deliveryMode: "preview", previewCode: newCode });
  }

  const pending = await c.env.DB.prepare("SELECT challenge_id, name, email, created_at FROM pending_signups WHERE challenge_id = ?")
    .bind(challengeId)
    .first<{ challenge_id: string; name: string; email: string; created_at: number }>();

  if (!pending) {
    return c.json({ error: "Challenge is no longer active." }, 400);
  }
  const elapsedSec = Math.floor((now - pending.created_at) / 1000);
  if (elapsedSec < 60) {
    return c.json({ error: `Please wait ${60 - elapsedSec}s before resending.`, retryAfterSeconds: 60 - elapsedSec }, 429);
  }

  const newCode = generateSixDigitOtp();
  const newHash = await sha256Hex(`${challengeId}:${newCode}`);
  if (otpMode === "brevo" || otpMode === "resend") {
    const sent = await sendLoginOtpEmail(c.env, pending.email, pending.name, newCode);
    if (!sent.ok) return c.json({ error: sent.error || "Could not resend email." }, 502);
    await c.env.DB.prepare(
      "UPDATE pending_signups SET code_hash = ?, attempts = 0, expires_at = ?, created_at = ? WHERE challenge_id = ?",
    )
      .bind(newHash, now + 10 * 60 * 1000, now, challengeId)
      .run();
    return c.json({ ok: true, maskedEmail: maskEmail(pending.email), deliveryMode: otpMode });
  }

  await c.env.DB.prepare(
    "UPDATE pending_signups SET code_hash = ?, attempts = 0, expires_at = ?, created_at = ? WHERE challenge_id = ?",
  )
    .bind(newHash, now + 10 * 60 * 1000, now, challengeId)
    .run();
  return c.json({ ok: true, maskedEmail: maskEmail(pending.email), deliveryMode: "preview", previewCode: newCode });
});

app.get("/api/auth/security-status", (c) => {
  const mode = getOtpDeliveryMode(c.env);
  return c.json({ emailOtpEnabled: mode !== "none", provider: mode });
});

app.post("/api/auth/logout", async (c) => {
  await destroySession(c.env.DB, c);
  return c.json({ ok: true });
});

app.post("/api/auth/logout-all", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "Please log in." }, 401);
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await destroySession(c.env.DB, c);
  return c.json({ ok: true });
});

app.post("/api/auth/change-password", async (c) => {
  const user = c.get("user");
  const currentHash = c.get("sessionHash");
  if (!user) return c.json({ error: "Please log in." }, 401);

  const body = await c.req.json<{ currentPassword?: string; newPassword?: string }>().catch(() => null);
  const currentPassword = body?.currentPassword ?? "";
  const newPassword = body?.newPassword ?? "";

  const pwCheck = validatePasswordStrength(newPassword);
  if (!pwCheck.ok) return c.json({ error: pwCheck.reason ?? "Weak password." }, 400);

  const row = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first<UserRow>();
  if (!row || !(await verifyPassword(currentPassword, row.password_salt, row.password_hash))) {
    return c.json({ error: "Current password is incorrect." }, 401);
  }

  const { saltHex, hashHex } = await hashPassword(newPassword);
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?")
    .bind(hashHex, saltHex, user.id)
    .run();

  // Revoke all OTHER active sessions immediately so leaked tokens are invalidated.
  if (currentHash) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?")
      .bind(user.id, currentHash)
      .run();
  }
  return c.json({ ok: true, revokedOtherSessions: true });
});

app.get("/api/auth/sessions", async (c) => {
  const user = c.get("user");
  const currentHash = c.get("sessionHash");
  if (!user) return c.json({ error: "Please log in." }, 401);

  const { results } = await c.env.DB.prepare(
    `SELECT token_hash, user_agent, ip_address, created_at, expires_at
     FROM sessions
     WHERE user_id = ? AND expires_at > ?
     ORDER BY created_at DESC`,
  )
    .bind(user.id, Date.now())
    .all<{
      token_hash: string;
      user_agent: string | null;
      ip_address: string | null;
      created_at: number;
      expires_at: number;
    }>();

  return c.json({
    sessions: results.map((s) => ({
      id: s.token_hash.slice(0, 12),
      userAgent: s.user_agent || "Unknown device",
      ipAddress: s.ip_address || "local",
      createdAt: s.created_at,
      expiresAt: s.expires_at,
      current: currentHash !== null && s.token_hash === currentHash,
    })),
  });
});

app.delete("/api/auth/sessions/:prefix", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "Please log in." }, 401);
  const prefix = c.req.param("prefix").replace(/[^a-f0-9]/gi, "").slice(0, 16);
  if (prefix.length < 8) return c.json({ error: "Invalid session ID." }, 400);

  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash LIKE ?")
    .bind(user.id, `${prefix}%`)
    .run();
  return c.json({ ok: true });
});

app.post("/api/workspaces", async (c) => {
  const user = c.get("user");
  if (!user) return c.json({ error: "Please log in." }, 401);
  const body = await c.req.json<{ name?: string; slug?: string }>().catch(() => null);
  const name = body?.name?.trim() ?? "";
  const slug = (body?.slug?.trim() || name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (name.length < 2 || slug.length < 2) return c.json({ error: "Valid name and slug are required." }, 400);

  try {
    const now = Date.now();
    const ins = await c.env.DB.prepare(
      "INSERT INTO workspaces (name, slug, plan, status_page_title, status_page_public, created_at) VALUES (?, ?, 'free', ?, 1, ?)",
    )
      .bind(name, slug, `${name} Status`, now)
      .run();
    const wsId = Number(ins.meta.last_row_id);
    await c.env.DB.prepare("INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)")
      .bind(wsId, user.id, now)
      .run();
    return c.json({ id: wsId, slug }, 201);
  } catch {
    return c.json({ error: "Workspace slug already exists." }, 409);
  }
});

app.patch("/api/workspaces/:slug/settings", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const body = await c.req
    .json<{ name?: string; statusPageTitle?: string; statusPagePublic?: boolean }>()
    .catch(() => null);

  const nextName = body?.name?.trim() || ws.name;
  const nextTitle = body?.statusPageTitle?.trim() || ws.statusPageTitle || `${nextName} Status`;
  const nextPublic = typeof body?.statusPagePublic === "boolean" ? (body.statusPagePublic ? 1 : 0) : ws.statusPagePublic ? 1 : 0;

  await c.env.DB.prepare(
    "UPDATE workspaces SET name = ?, status_page_title = ?, status_page_public = ? WHERE id = ?",
  )
    .bind(nextName, nextTitle, nextPublic, ws.id)
    .run();

  await writeAuditLog(
    c.env.DB,
    ws.id,
    user.id,
    user.name,
    "workspace.updated",
    `Updated settings (name="${nextName}", public=${nextPublic === 1})`,
  );
  return c.json({ ok: true, name: nextName, statusPageTitle: nextTitle, statusPagePublic: nextPublic === 1 });
});

// ---------------------------------------------------------------------------
// Dashboard & SLA Export
// ---------------------------------------------------------------------------

app.get("/api/workspaces/:slug/dashboard", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  const [monitors, incidents] = await Promise.all([
    loadMonitorItems(c.env.DB, ws.id),
    loadIncidents(c.env.DB, ws.id),
  ]);

  const resolvedInc = incidents.filter((i) => i.resolvedAt !== null);
  const mttrSec =
    resolvedInc.length > 0
      ? Math.round(resolvedInc.reduce((sum, i) => sum + i.durationSec, 0) / resolvedInc.length)
      : 0;
  const allLatencies = monitors.flatMap((m) => m.recentChecks.map((ch) => ch.latencyMs));
  const avgUptime30 =
    monitors.length > 0
      ? Math.round((monitors.reduce((sum, m) => sum + m.uptime30d, 0) / monitors.length) * 100) / 100
      : 100;

  const summary: DashboardSummary = {
    totalMonitors: monitors.length,
    upMonitors: monitors.filter((m) => m.state === "UP").length,
    downMonitors: monitors.filter((m) => m.state === "DOWN").length,
    softFailMonitors: monitors.filter((m) => m.state === "SOFT_FAIL").length,
    maintenanceMonitors: monitors.filter((m) => m.state === "MAINTENANCE").length,
    activeIncidents: incidents.filter((i) => i.status !== "resolved").length,
    uptime30d: avgUptime30,
    p95LatencyMs: percentile(allLatencies, 95),
    mttrSec,
  };

  return c.json({ workspace: ws, summary, monitors, incidents });
});

app.get("/api/workspaces/:slug/reports/sla.csv", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  const monitors = await loadMonitorItems(c.env.DB, ws.id);
  const header = "monitor,url,state,uptime_30d_pct,uptime_90d_pct,p50_ms,p95_ms,p99_ms\n";
  const rows = monitors
    .map(
      (m) =>
        `"${m.name.replace(/"/g, '""')}","${m.url}",${m.state},${m.uptime30d},${m.uptime90d},${m.p50LatencyMs},${m.p95LatencyMs},${m.p99LatencyMs}`,
    )
    .join("\n");
  return new Response(header + rows + "\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ws.slug}-sla-report.csv"`,
    },
  });
});

// ---------------------------------------------------------------------------
// Monitors CRUD & Check Execution
// ---------------------------------------------------------------------------

app.get("/api/workspaces/:slug/monitors", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  return c.json({ monitors: await loadMonitorItems(c.env.DB, ws.id) });
});

app.post("/api/workspaces/:slug/monitors", requireWorkspaceRole("engineer"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const body = await c.req
    .json<{
      name?: string;
      url?: string;
      method?: "GET" | "HEAD" | "POST";
      intervalSec?: number;
      timeoutMs?: number;
      expectedStatus?: number;
      keyword?: string;
      showOnStatus?: boolean;
    }>()
    .catch(() => null);

  const name = body?.name?.trim() ?? "";
  const urlCheck = validateMonitorUrl(body?.url ?? "");
  if (name.length < 2) return c.json({ error: "Monitor name must be at least 2 characters." }, 400);
  if (!urlCheck.ok) return c.json({ error: urlCheck.reason ?? "Invalid URL." }, 400);

  const method = body?.method === "POST" || body?.method === "HEAD" ? body.method : "GET";
  const intervalSec = Math.max(60, Math.min(3600, Number(body?.intervalSec ?? 60)));
  const timeoutMs = Math.max(1000, Math.min(15000, Number(body?.timeoutMs ?? 8000)));
  const expectedStatus = Math.max(100, Math.min(599, Number(body?.expectedStatus ?? 200)));
  const keyword = body?.keyword?.trim() || null;
  const showOnStatus = body?.showOnStatus === false ? 0 : 1;
  const now = Date.now();

  const ins = await c.env.DB.prepare(
    `INSERT INTO monitors (workspace_id, name, url, method, headers_json, interval_sec, timeout_ms, expected_status, keyword, is_paused, state, consec_fails, next_check_at, show_on_status, created_at)
     VALUES (?, ?, ?, ?, '{}', ?, ?, ?, ?, 0, 'UP', 0, ?, ?, ?)`,
  )
    .bind(ws.id, name, urlCheck.normalizedUrl!, method, intervalSec, timeoutMs, expectedStatus, keyword, now, showOnStatus, now)
    .run();
  const id = Number(ins.meta.last_row_id);
  await writeAuditLog(c.env.DB, ws.id, user.id, user.name, "monitor.created", `Created monitor "${name}" (${urlCheck.normalizedUrl})`);
  return c.json({ id }, 201);
});

app.patch("/api/workspaces/:slug/monitors/:id", requireWorkspaceRole("engineer"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  const existing = await c.env.DB.prepare("SELECT * FROM monitors WHERE id = ? AND workspace_id = ?")
    .bind(id, ws.id)
    .first<MonitorRow>();
  if (!existing) return c.json({ error: "Monitor not found." }, 404);

  const body = await c.req
    .json<{
      isPaused?: boolean;
      maintenanceMinutes?: number | null;
      maintenanceNote?: string | null;
      showOnStatus?: boolean;
    }>()
    .catch(() => null);

  let isPaused = existing.is_paused;
  let maintUntil = existing.maintenance_until;
  let maintNote = existing.maintenance_note;
  let state = existing.state;
  let showOnStatus = existing.show_on_status;

  if (typeof body?.isPaused === "boolean") {
    isPaused = body.isPaused ? 1 : 0;
    state = isPaused === 1 ? "PAUSED" : "UP";
    await writeAuditLog(c.env.DB, ws.id, user.id, user.name, isPaused ? "monitor.paused" : "monitor.resumed", existing.name);
  }
  if (body && "maintenanceMinutes" in body) {
    if (body.maintenanceMinutes && body.maintenanceMinutes > 0) {
      maintUntil = Date.now() + body.maintenanceMinutes * 60_000;
      maintNote = body.maintenanceNote?.trim() || "Scheduled maintenance";
      state = "MAINTENANCE";
      await writeAuditLog(
        c.env.DB,
        ws.id,
        user.id,
        user.name,
        "monitor.maintenance",
        `Enabled ${body.maintenanceMinutes}m maintenance on ${existing.name}`,
      );
    } else {
      maintUntil = null;
      maintNote = null;
      if (state === "MAINTENANCE") state = isPaused ? "PAUSED" : "UP";
    }
  }
  if (typeof body?.showOnStatus === "boolean") showOnStatus = body.showOnStatus ? 1 : 0;

  await c.env.DB.prepare(
    "UPDATE monitors SET is_paused = ?, maintenance_until = ?, maintenance_note = ?, state = ?, show_on_status = ? WHERE id = ? AND workspace_id = ?",
  )
    .bind(isPaused, maintUntil, maintNote, state, showOnStatus, id, ws.id)
    .run();
  return c.json({ ok: true, state });
});

app.delete("/api/workspaces/:slug/monitors/:id", requireWorkspaceRole("engineer"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare("SELECT name FROM monitors WHERE id = ? AND workspace_id = ?")
    .bind(id, ws.id)
    .first<{ name: string }>();
  if (!row) return c.json({ error: "Monitor not found." }, 404);
  await c.env.DB.prepare("DELETE FROM monitors WHERE id = ? AND workspace_id = ?").bind(id, ws.id).run();
  await writeAuditLog(c.env.DB, ws.id, user.id, user.name, "monitor.deleted", `Deleted monitor "${row.name}"`);
  return c.json({ ok: true });
});

app.post("/api/workspaces/:slug/monitors/:id/check", requireWorkspaceRole("engineer"), async (c) => {
  const ws = c.get("workspace")!;
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ simulate?: "fail" | "pass" }>().catch(() => ({ simulate: undefined }));
  const monitor = await c.env.DB.prepare("SELECT * FROM monitors WHERE id = ? AND workspace_id = ?")
    .bind(id, ws.id)
    .first<MonitorRow>();
  if (!monitor) return c.json({ error: "Monitor not found." }, 404);

  const result = await runSingleMonitorCheck(c.env.DB, monitor, body?.simulate);
  return c.json({ result });
});

// ---------------------------------------------------------------------------
// Incidents & Post-Mortems
// ---------------------------------------------------------------------------

app.get("/api/workspaces/:slug/incidents", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  return c.json({ incidents: await loadIncidents(c.env.DB, ws.id) });
});

app.post("/api/workspaces/:slug/incidents/:id/updates", requireWorkspaceRole("engineer"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const incidentId = Number(c.req.param("id"));
  const body = await c.req
    .json<{ status?: IncidentStatus; message?: string; rootCause?: string }>()
    .catch(() => null);

  const status = body?.status;
  const message = body?.message?.trim() ?? "";
  if (!status || !["investigating", "identified", "monitoring", "resolved"].includes(status)) {
    return c.json({ error: "Valid status is required." }, 400);
  }
  if (message.length < 3) return c.json({ error: "Update message is required." }, 400);

  const inc = await c.env.DB.prepare("SELECT * FROM incidents WHERE id = ? AND workspace_id = ?")
    .bind(incidentId, ws.id)
    .first<{ id: number; code: string; monitor_id: number; acknowledged_at: number | null; root_cause: string | null }>();
  if (!inc) return c.json({ error: "Incident not found." }, 404);

  const now = Date.now();
  await c.env.DB.prepare(
    "INSERT INTO incident_updates (incident_id, user_id, author_name, status, message, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(incidentId, user.id, user.name, status, message, now)
    .run();

  const resolvedAt = status === "resolved" ? now : null;
  const nextRootCause = body?.rootCause !== undefined ? body.rootCause.trim() : inc.root_cause;
  await c.env.DB.prepare(
    "UPDATE incidents SET status = ?, acknowledged_at = COALESCE(acknowledged_at, ?), resolved_at = COALESCE(?, resolved_at), root_cause = ? WHERE id = ?",
  )
    .bind(status, now, resolvedAt, nextRootCause, incidentId)
    .run();

  if (status === "resolved") {
    await c.env.DB.prepare("UPDATE monitors SET state = 'UP', consec_fails = 0 WHERE id = ?").bind(inc.monitor_id).run();
  }
  await writeAuditLog(c.env.DB, ws.id, user.id, user.name, "incident.updated", `${inc.code} → ${status}: ${message}`);
  return c.json({ ok: true });
});

app.get("/api/workspaces/:slug/incidents/:id/postmortem", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  const incidentId = Number(c.req.param("id"));
  const incidents = await loadIncidents(c.env.DB, ws.id);
  const inc = incidents.find((i) => i.id === incidentId);
  if (!inc) return c.json({ error: "Incident not found." }, 404);

  const markdown = generatePostmortemMarkdown({
    code: inc.code,
    title: inc.title,
    monitorName: inc.monitorName,
    monitorUrl: inc.monitorUrl,
    severity: inc.severity,
    status: inc.status,
    startedAt: inc.startedAt,
    resolvedAt: inc.resolvedAt,
    rootCause: inc.rootCause,
    updates: inc.updates,
  });
  return c.json({ markdown });
});

// ---------------------------------------------------------------------------
// Alert Channels & Webhook Testing
// ---------------------------------------------------------------------------

app.get("/api/workspaces/:slug/alerts", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  const { results: channels } = await c.env.DB.prepare(
    "SELECT id, workspace_id, name, type, target_url, cooldown_sec, enabled, last_alert_at, created_at FROM alert_channels WHERE workspace_id = ? ORDER BY id ASC",
  )
    .bind(ws.id)
    .all<{
      id: number;
      workspace_id: number;
      name: string;
      type: "slack" | "discord" | "webhook";
      target_url: string;
      cooldown_sec: number;
      enabled: number;
      last_alert_at: number | null;
      created_at: number;
    }>();

  const items: AlertChannelItem[] = [];
  for (const ch of channels) {
    const { results: deliv } = await c.env.DB.prepare(
      "SELECT id, event_type, status_code, ok, error_message, created_at FROM alert_deliveries WHERE channel_id = ? ORDER BY created_at DESC LIMIT 5",
    )
      .bind(ch.id)
      .all<{
        id: number;
        event_type: string;
        status_code: number | null;
        ok: number;
        error_message: string | null;
        created_at: number;
      }>();
    items.push({
      id: ch.id,
      workspaceId: ch.workspace_id,
      name: ch.name,
      type: ch.type,
      targetUrl: ch.target_url,
      cooldownSec: ch.cooldown_sec,
      enabled: ch.enabled === 1,
      lastAlertAt: ch.last_alert_at,
      createdAt: ch.created_at,
      recentDeliveries: deliv.map((d) => ({
        id: d.id,
        eventType: d.event_type,
        statusCode: d.status_code,
        ok: d.ok === 1,
        errorMessage: d.error_message,
        createdAt: d.created_at,
      })),
    });
  }
  return c.json({ channels: items });
});

app.post("/api/workspaces/:slug/alerts", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const body = await c.req
    .json<{ name?: string; type?: "slack" | "discord" | "webhook"; targetUrl?: string; cooldownSec?: number }>()
    .catch(() => null);

  const name = body?.name?.trim() ?? "";
  const type = body?.type === "slack" || body?.type === "discord" ? body.type : "webhook";
  const urlCheck = validateMonitorUrl(body?.targetUrl ?? "");
  if (name.length < 2) return c.json({ error: "Channel name is required." }, 400);
  if (!urlCheck.ok) return c.json({ error: urlCheck.reason ?? "Invalid target URL." }, 400);

  const cooldownSec = Math.max(60, Math.min(3600, Number(body?.cooldownSec ?? 300)));
  const signingSecret = `whsec_${bytesToHex(crypto.getRandomValues(new Uint8Array(16)))}`;
  const ins = await c.env.DB.prepare(
    "INSERT INTO alert_channels (workspace_id, name, type, target_url, signing_secret, cooldown_sec, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
  )
    .bind(ws.id, name, type, urlCheck.normalizedUrl!, signingSecret, cooldownSec, Date.now())
    .run();
  await writeAuditLog(c.env.DB, ws.id, user.id, user.name, "alert.created", `Added ${type} channel "${name}"`);
  return c.json({ id: Number(ins.meta.last_row_id), signingSecret }, 201);
});

app.delete("/api/workspaces/:slug/alerts/:id", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const id = Number(c.req.param("id"));
  await c.env.DB.prepare("DELETE FROM alert_channels WHERE id = ? AND workspace_id = ?").bind(id, ws.id).run();
  return c.json({ ok: true });
});

app.post("/api/workspaces/:slug/alerts/:id/test", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const id = Number(c.req.param("id"));
  const outcomes = await dispatchWorkspaceAlerts(
    c.env.DB,
    ws.id,
    null,
    "test.ping",
    { title: `Test Alert from ${ws.name}`, summary: "Your PulseWatch webhook signing & routing is working." },
    true,
    id,
  );
  return c.json({ outcomes });
});

// ---------------------------------------------------------------------------
// Team Members, Scoped CI/CD API Keys & Audit Logs
// ---------------------------------------------------------------------------

app.get("/api/workspaces/:slug/members", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  const { results } = await c.env.DB.prepare(
    `SELECT wm.id, wm.user_id, u.name, u.email, wm.role, wm.created_at
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ?
     ORDER BY wm.id ASC`,
  )
    .bind(ws.id)
    .all<{ id: number; user_id: number; name: string; email: string; role: WorkspaceRole; created_at: number }>();

  const members: WorkspaceMemberItem[] = results.map((r) => ({
    id: r.id,
    userId: r.user_id,
    name: r.name,
    email: r.email,
    role: r.role,
    createdAt: r.created_at,
  }));
  return c.json({ members });
});

app.patch("/api/workspaces/:slug/members/:id", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const actor = c.get("user")!;
  const memberId = Number(c.req.param("id"));
  const body = await c.req.json<{ role?: WorkspaceRole }>().catch(() => null);
  const role = body?.role;
  if (!role || !["owner", "admin", "engineer", "viewer"].includes(role)) {
    return c.json({ error: "Invalid role." }, 400);
  }
  await c.env.DB.prepare("UPDATE workspace_members SET role = ? WHERE id = ? AND workspace_id = ?")
    .bind(role, memberId, ws.id)
    .run();
  await writeAuditLog(c.env.DB, ws.id, actor.id, actor.name, "member.role_changed", `Member #${memberId} → ${role}`);
  return c.json({ ok: true });
});

app.get("/api/workspaces/:slug/api-keys", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, prefix, scopes, last_used_at, revoked_at, created_at FROM api_keys WHERE workspace_id = ? ORDER BY id DESC",
  )
    .bind(ws.id)
    .all<{
      id: number;
      name: string;
      prefix: string;
      scopes: string;
      last_used_at: number | null;
      revoked_at: number | null;
      created_at: number;
    }>();

  const keys: ApiKeyItem[] = results.map((k) => ({
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    scopes: k.scopes,
    lastUsedAt: k.last_used_at,
    revokedAt: k.revoked_at,
    createdAt: k.created_at,
  }));
  return c.json({ keys });
});

app.post("/api/workspaces/:slug/api-keys", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const body = await c.req.json<{ name?: string; scopes?: string }>().catch(() => null);
  const name = body?.name?.trim() ?? "";
  if (name.length < 2) return c.json({ error: "API key name is required." }, 400);

  const rawKey = `pw_live_${bytesToHex(crypto.getRandomValues(new Uint8Array(16)))}`;
  const keyHash = await sha256Hex(rawKey);
  const prefix = rawKey.slice(0, 12);
  const scopes = body?.scopes?.trim() || "monitors:read,monitors:maintenance";

  const ins = await c.env.DB.prepare(
    "INSERT INTO api_keys (workspace_id, name, key_hash, prefix, scopes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(ws.id, name, keyHash, prefix, scopes, user.id, Date.now())
    .run();
  await writeAuditLog(c.env.DB, ws.id, user.id, user.name, "apikey.created", `Created API key "${name}" (${prefix}…)`);
  return c.json({ id: Number(ins.meta.last_row_id), rawKey, prefix }, 201);
});

app.delete("/api/workspaces/:slug/api-keys/:id", requireWorkspaceRole("admin"), async (c) => {
  const ws = c.get("workspace")!;
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  await c.env.DB.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND workspace_id = ?")
    .bind(Date.now(), id, ws.id)
    .run();
  await writeAuditLog(c.env.DB, ws.id, user.id, user.name, "apikey.revoked", `Revoked API key #${id}`);
  return c.json({ ok: true });
});

app.get("/api/workspaces/:slug/audit-logs", requireWorkspaceRole("viewer"), async (c) => {
  const ws = c.get("workspace")!;
  const { results } = await c.env.DB.prepare(
    "SELECT id, actor_name, action, details, created_at FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 40",
  )
    .bind(ws.id)
    .all<{ id: number; actor_name: string; action: string; details: string; created_at: number }>();
  const logs: AuditLogItem[] = results.map((r) => ({
    id: r.id,
    actorName: r.actor_name,
    action: r.action,
    details: r.details,
    createdAt: r.created_at,
  }));
  return c.json({ logs });
});

// ---------------------------------------------------------------------------
// Public Status Page (Unauthenticated)
// ---------------------------------------------------------------------------

app.get("/api/status/:slug", async (c) => {
  const slug = c.req.param("slug");
  const ws = await c.env.DB.prepare("SELECT * FROM workspaces WHERE slug = ? AND status_page_public = 1")
    .bind(slug)
    .first<{ id: number; name: string; slug: string; status_page_title: string | null }>();
  if (!ws) return c.json({ error: "Public status page not found." }, 404);

  const [monitors, incidents] = await Promise.all([loadMonitorItems(c.env.DB, ws.id), loadIncidents(c.env.DB, ws.id)]);
  const publicMonitors = monitors.filter((m) => m.showOnStatus);
  const anyDown = publicMonitors.some((m) => m.state === "DOWN");
  const anySoft = publicMonitors.some((m) => m.state === "SOFT_FAIL" || m.state === "MAINTENANCE");

  const payload: PublicStatusPayload = {
    workspaceName: ws.name,
    slug: ws.slug,
    title: ws.status_page_title || `${ws.name} Status`,
    overall: anyDown ? "outage" : anySoft ? "degraded" : "operational",
    components: publicMonitors.map((m) => ({
      id: m.id,
      name: m.name,
      state: m.state,
      uptime90d: m.uptime90d,
      lastLatencyMs: m.lastLatencyMs,
      rollups: m.rollups,
    })),
    activeIncidents: incidents.filter((i) => i.status !== "resolved"),
    recentIncidents: incidents.filter((i) => i.status === "resolved").slice(0, 5),
    updatedAt: Date.now(),
  };
  return c.json(payload);
});

// ---------------------------------------------------------------------------
// CI/CD Scoped API Key Endpoint
// ---------------------------------------------------------------------------

app.post("/api/v1/monitors/:id/maintenance", async (c) => {
  const authHeader = c.req.header("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token.startsWith("pw_live_")) {
    return c.json({ error: "Valid Bearer pw_live_ API key required." }, 401);
  }
  const keyHash = await sha256Hex(token);
  const keyRow = await c.env.DB.prepare(
    "SELECT id, workspace_id, name, scopes, revoked_at FROM api_keys WHERE key_hash = ?",
  )
    .bind(keyHash)
    .first<{ id: number; workspace_id: number; name: string; scopes: string; revoked_at: number | null }>();
  if (!keyRow || keyRow.revoked_at) return c.json({ error: "API key invalid or revoked." }, 401);
  if (!keyRow.scopes.includes("monitors:maintenance")) return c.json({ error: "Insufficient API key scope." }, 403);

  const monitorId = Number(c.req.param("id"));
  const body = await c.req.json<{ minutes?: number; note?: string }>().catch(() => ({ minutes: 15, note: "CI deploy" }));
  const minutes = Math.max(1, Math.min(240, Number(body?.minutes ?? 15)));
  const until = Date.now() + minutes * 60_000;

  const upd = await c.env.DB.prepare(
    "UPDATE monitors SET maintenance_until = ?, maintenance_note = ?, state = 'MAINTENANCE' WHERE id = ? AND workspace_id = ?",
  )
    .bind(until, body?.note?.trim() || "CI/CD maintenance window", monitorId, keyRow.workspace_id)
    .run();
  if (!upd.meta.changes) return c.json({ error: "Monitor not found in API key workspace." }, 404);

  await c.env.DB.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").bind(Date.now(), keyRow.id).run();
  await writeAuditLog(
    c.env.DB,
    keyRow.workspace_id,
    null,
    `API Key: ${keyRow.name}`,
    "monitor.maintenance",
    `Paused monitor #${monitorId} for ${minutes}m via CI/CD API`,
  );
  return c.json({ ok: true, maintenanceUntil: until });
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runDueChecks(env.DB));
  },
};
