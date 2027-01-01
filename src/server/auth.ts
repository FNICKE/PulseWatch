import { createMiddleware } from "hono/factory";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { hasRole } from "../shared/engine";
import type { WorkspaceRole } from "../shared/types";
import type { AppEnv, UserRow, WorkspaceMemberCheckRow } from "./types";

const SESSION_COOKIE = "pw_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const PBKDF2_ITERATIONS = 10_000;

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(buf));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export async function hashPassword(password: string, existingSaltHex?: string): Promise<{ saltHex: string; hashHex: string }> {
  const saltBytes = existingSaltHex ? hexToBytes(existingSaltHex) : crypto.getRandomValues(new Uint8Array(16));
  const saltHex = bytesToHex(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: PBKDF2_ITERATIONS },
    keyMaterial,
    256,
  );
  return { saltHex, hashHex: bytesToHex(new Uint8Array(bits)) };
}

export async function verifyPassword(password: string, saltHex: string, expectedHex: string): Promise<boolean> {
  const { hashHex } = await hashPassword(password, saltHex);
  return timingSafeEqual(hashHex, expectedHex);
}

export async function createSession(
  db: D1Database,
  userId: number,
  c: Parameters<typeof setCookie>[0],
  meta?: { userAgent?: string; ipAddress?: string },
): Promise<string> {
  const raw = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(raw);
  const now = Date.now();
  const ua = (meta?.userAgent ?? "").slice(0, 180) || "Unknown device";
  const ip = (meta?.ipAddress ?? "local").slice(0, 64);
  await db
    .prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip_address, last_active_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(tokenHash, userId, now + SESSION_TTL_MS, now, ua, ip, now)
    .run();

  setCookie(c, SESSION_COOKIE, raw, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: c.req.url.startsWith("https://"),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  return tokenHash;
}

export async function destroySession(db: D1Database, c: Parameters<typeof deleteCookie>[0]): Promise<void> {
  const raw = getCookie(c, SESSION_COOKIE);
  if (raw) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(raw)).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export const attachAuth = createMiddleware<AppEnv>(async (c, next) => {
  c.set("user", null);
  c.set("workspace", null);
  c.set("sessionHash", null);
  const raw = getCookie(c, SESSION_COOKIE);
  if (raw) {
    const tokenHash = await sha256Hex(raw);
    const now = Date.now();
    const row = await c.env.DB.prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
      .bind(tokenHash, now)
      .first<UserRow>();
    if (row) {
      c.set("user", { id: row.id, name: row.name, email: row.email, createdAt: row.created_at });
      c.set("sessionHash", tokenHash);
    }
  }
  await next();
});

export function requireWorkspaceRole(minRole: WorkspaceRole) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Please log in to continue." }, 401);

    const slug = c.req.param("slug");
    if (!slug) return c.json({ error: "Workspace slug is required." }, 400);

    const row = await c.env.DB.prepare(
      `SELECT w.*, wm.role
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.id
       WHERE w.slug = ? AND wm.user_id = ?`,
    )
      .bind(slug, user.id)
      .first<WorkspaceMemberCheckRow>();

    if (!row) return c.json({ error: "Workspace not found or access denied." }, 404);
    if (!hasRole(row.role, minRole)) {
      return c.json({ error: `Requires ${minRole} role or higher (you are ${row.role}).` }, 403);
    }

    c.set("workspace", {
      id: row.id,
      name: row.name,
      slug: row.slug,
      plan: row.plan,
      statusPageTitle: row.status_page_title,
      statusPagePublic: row.status_page_public === 1,
      role: row.role,
      createdAt: row.created_at,
    });
    await next();
  });
}

export async function writeAuditLog(
  db: D1Database,
  workspaceId: number,
  userId: number | null,
  actorName: string,
  action: string,
  details: string,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO audit_logs (workspace_id, user_id, actor_name, action, details, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(workspaceId, userId, actorName, action, details, Date.now())
    .run();
}
