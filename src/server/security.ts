import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./types";

const MAX_LOGIN_FAILURES = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const MAX_SIGNUPS_PER_IP = 5;

export function getClientIp(c: { req: { header: (name: string) => string | undefined } }): string {
  return (
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  );
}

/**
 * Adds strict HTTP security headers on every response.
 */
export const securityHeaders = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  );
  if (c.req.url.startsWith("https://")) {
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
});

/**
 * Same-origin CSRF guard for cookie-authenticated mutating API calls.
 * Skips Bearer API-key endpoints under /api/v1/.
 */
export const csrfOriginGuard = createMiddleware<AppEnv>(async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS" || c.req.path.startsWith("/api/v1/")) {
    await next();
    return;
  }

  const origin = c.req.header("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      const reqHost = new URL(c.req.url).host;
      if (originHost !== reqHost) {
        return c.json({ error: "Cross-origin request blocked." }, 403);
      }
    } catch {
      return c.json({ error: "Invalid Origin header." }, 403);
    }
  }
  await next();
});

export function validatePasswordStrength(password: string): { ok: boolean; reason?: string } {
  if (password.length < 8) {
    return { ok: false, reason: "Password must be at least 8 characters long." };
  }
  if (password.length > 128) {
    return { ok: false, reason: "Password must be 128 characters or fewer." };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, reason: "Password must include at least one letter and one number." };
  }
  return { ok: true };
}

export async function checkRateLimit(
  db: D1Database,
  key: string,
): Promise<{ blocked: boolean; retryAfterSeconds: number }> {
  const row = await db
    .prepare("SELECT attempts, window_start, locked_until FROM auth_attempts WHERE key = ?")
    .bind(key)
    .first<{ attempts: number; window_start: number; locked_until: number | null }>();

  const now = Date.now();
  if (row?.locked_until && row.locked_until > now) {
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((row.locked_until - now) / 1000)),
    };
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

export async function recordAuthFailure(
  db: D1Database,
  key: string,
  maxAttempts = MAX_LOGIN_FAILURES,
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const now = Date.now();
  const row = await db
    .prepare("SELECT attempts, window_start FROM auth_attempts WHERE key = ?")
    .bind(key)
    .first<{ attempts: number; window_start: number }>();

  const expired = !row || now - row.window_start > LOGIN_WINDOW_MS;
  const nextAttempts = expired ? 1 : row.attempts + 1;
  const nextWindowStart = expired ? now : row.window_start;
  const lockedUntil = nextAttempts >= maxAttempts ? now + LOGIN_LOCK_MS : null;

  await db
    .prepare(
      `INSERT INTO auth_attempts (key, attempts, window_start, locked_until)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET attempts = excluded.attempts, window_start = excluded.window_start, locked_until = excluded.locked_until`,
    )
    .bind(key, nextAttempts, nextWindowStart, lockedUntil)
    .run();

  return {
    locked: lockedUntil !== null,
    retryAfterSeconds: lockedUntil ? Math.ceil(LOGIN_LOCK_MS / 1000) : 0,
  };
}

export async function clearAuthFailures(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM auth_attempts WHERE key = ?").bind(key).run();
}

export async function checkSignupLimit(db: D1Database, ip: string): Promise<{ blocked: boolean; retryAfterSeconds: number }> {
  const key = `signup:${ip}`;
  const existing = await checkRateLimit(db, key);
  if (existing.blocked) return existing;
  const rec = await recordAuthFailure(db, key, MAX_SIGNUPS_PER_IP + 1);
  if (rec.locked) return { blocked: true, retryAfterSeconds: rec.retryAfterSeconds };
  return { blocked: false, retryAfterSeconds: 0 };
}
