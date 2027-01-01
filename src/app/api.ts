import type {
  AlertChannelItem,
  ApiKeyItem,
  AuditLogItem,
  DashboardSummary,
  IncidentItem,
  IncidentStatus,
  MonitorItem,
  PublicStatusPayload,
  PublicUser,
  WorkspaceMemberItem,
  WorkspaceMembership,
  WorkspaceRole,
} from "../shared/types";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  return data;
}

export const api = {
  me: () => req<{ user: PublicUser | null; workspaces: WorkspaceMembership[] }>("/api/auth/me"),
  login: (email: string, password: string) =>
    req<{
      requiresOtp?: boolean;
      challengeId?: string;
      maskedEmail?: string;
      deliveryMode?: "brevo" | "resend" | "preview";
      previewCode?: string;
      user?: PublicUser;
    }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  verifyOtp: (challengeId: string, code: string) =>
    req<{ user: PublicUser }>("/api/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    }),
  resendOtp: (challengeId: string) =>
    req<{ ok: boolean; maskedEmail: string; deliveryMode: "brevo" | "resend" | "preview"; previewCode?: string }>(
      "/api/auth/resend-otp",
      { method: "POST", body: JSON.stringify({ challengeId }) },
    ),
  securityStatus: () =>
    req<{ emailOtpEnabled: boolean; provider: "brevo" | "resend" | "preview" | "none" }>("/api/auth/security-status"),
  register: (name: string, email: string, password: string, workspaceName?: string) =>
    req<{
      requiresOtp?: boolean;
      challengeId?: string;
      maskedEmail?: string;
      deliveryMode?: "brevo" | "resend" | "preview";
      previewCode?: string;
      user?: PublicUser;
      defaultSlug?: string;
    }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, workspaceName }),
    }),
  logout: () => req<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  dashboard: (slug: string) =>
    req<{
      workspace: WorkspaceMembership;
      summary: DashboardSummary;
      monitors: MonitorItem[];
      incidents: IncidentItem[];
    }>(`/api/workspaces/${slug}/dashboard`),

  createMonitor: (
    slug: string,
    payload: {
      name: string;
      url: string;
      method: "GET" | "HEAD" | "POST";
      intervalSec: number;
      expectedStatus: number;
      keyword?: string;
    },
  ) => req<{ id: number }>(`/api/workspaces/${slug}/monitors`, { method: "POST", body: JSON.stringify(payload) }),

  updateMonitor: (
    slug: string,
    id: number,
    payload: { isPaused?: boolean; maintenanceMinutes?: number | null; maintenanceNote?: string },
  ) => req<{ ok: boolean; state: string }>(`/api/workspaces/${slug}/monitors/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),

  deleteMonitor: (slug: string, id: number) =>
    req<{ ok: boolean }>(`/api/workspaces/${slug}/monitors/${id}`, { method: "DELETE" }),

  runCheck: (slug: string, id: number, simulate?: "fail" | "pass") =>
    req<{ result: { ok: boolean; state?: string; nextState: string; event: string; latencyMs: number; errorReason: string | null } }>(
      `/api/workspaces/${slug}/monitors/${id}/check`,
      { method: "POST", body: JSON.stringify({ simulate }) },
    ),

  addIncidentUpdate: (slug: string, id: number, payload: { status: IncidentStatus; message: string; rootCause?: string }) =>
    req<{ ok: boolean }>(`/api/workspaces/${slug}/incidents/${id}/updates`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getPostmortem: (slug: string, id: number) =>
    req<{ markdown: string }>(`/api/workspaces/${slug}/incidents/${id}/postmortem`),

  alerts: (slug: string) => req<{ channels: AlertChannelItem[] }>(`/api/workspaces/${slug}/alerts`),
  createAlert: (slug: string, payload: { name: string; type: "slack" | "discord" | "webhook"; targetUrl: string; cooldownSec: number }) =>
    req<{ id: number; signingSecret: string }>(`/api/workspaces/${slug}/alerts`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteAlert: (slug: string, id: number) =>
    req<{ ok: boolean }>(`/api/workspaces/${slug}/alerts/${id}`, { method: "DELETE" }),
  testAlert: (slug: string, id: number) =>
    req<{ outcomes: Array<{ ok: boolean; statusCode: number | null; error: string | null }> }>(
      `/api/workspaces/${slug}/alerts/${id}/test`,
      { method: "POST" },
    ),

  members: (slug: string) => req<{ members: WorkspaceMemberItem[] }>(`/api/workspaces/${slug}/members`),
  updateMemberRole: (slug: string, id: number, role: WorkspaceRole) =>
    req<{ ok: boolean }>(`/api/workspaces/${slug}/members/${id}`, { method: "PATCH", body: JSON.stringify({ role }) }),

  apiKeys: (slug: string) => req<{ keys: ApiKeyItem[] }>(`/api/workspaces/${slug}/api-keys`),
  createApiKey: (slug: string, name: string) =>
    req<{ id: number; rawKey: string; prefix: string }>(`/api/workspaces/${slug}/api-keys`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  revokeApiKey: (slug: string, id: number) =>
    req<{ ok: boolean }>(`/api/workspaces/${slug}/api-keys/${id}`, { method: "DELETE" }),

  auditLogs: (slug: string) => req<{ logs: AuditLogItem[] }>(`/api/workspaces/${slug}/audit-logs`),
  publicStatus: (slug: string) => req<PublicStatusPayload>(`/api/status/${slug}`),
};
