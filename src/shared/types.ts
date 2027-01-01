export type WorkspaceRole = "owner" | "admin" | "engineer" | "viewer";
export type MonitorMethod = "GET" | "HEAD" | "POST";
export type MonitorState = "UP" | "SOFT_FAIL" | "DOWN" | "PAUSED" | "MAINTENANCE";
export type IncidentStatus = "investigating" | "identified" | "monitoring" | "resolved";
export type IncidentSeverity = "minor" | "major" | "critical";
export type AlertChannelType = "slack" | "discord" | "webhook";

export interface PublicUser {
  id: number;
  name: string;
  email: string;
  createdAt: number;
}

export interface WorkspaceMembership {
  id: number;
  name: string;
  slug: string;
  plan: "free" | "pro" | "team";
  statusPageTitle: string | null;
  statusPagePublic: boolean;
  role: WorkspaceRole;
  createdAt: number;
}

export interface DailyRollup {
  day: string;
  totalChecks: number;
  upChecks: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  uptimePct: number;
}

export interface CheckResultItem {
  id: number;
  monitorId: number;
  statusCode: number | null;
  latencyMs: number;
  ok: boolean;
  errorReason: string | null;
  region: string;
  checkedAt: number;
}

export interface MonitorItem {
  id: number;
  workspaceId: number;
  name: string;
  url: string;
  method: MonitorMethod;
  headers: Record<string, string>;
  intervalSec: number;
  timeoutMs: number;
  expectedStatus: number;
  keyword: string | null;
  isPaused: boolean;
  maintenanceUntil: number | null;
  maintenanceNote: string | null;
  state: MonitorState;
  consecFails: number;
  lastStatusCode: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastCheckedAt: number | null;
  nextCheckAt: number;
  showOnStatus: boolean;
  uptime30d: number;
  uptime90d: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  rollups: DailyRollup[];
  recentChecks: CheckResultItem[];
}

export interface IncidentUpdateItem {
  id: number;
  incidentId: number;
  authorName: string;
  status: IncidentStatus;
  message: string;
  createdAt: number;
}

export interface IncidentItem {
  id: number;
  workspaceId: number;
  monitorId: number;
  monitorName: string;
  monitorUrl: string;
  code: string;
  title: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  startedAt: number;
  acknowledgedAt: number | null;
  resolvedAt: number | null;
  durationSec: number;
  rootCause: string | null;
  postmortemMd: string | null;
  updates: IncidentUpdateItem[];
}

export interface AlertChannelItem {
  id: number;
  workspaceId: number;
  name: string;
  type: AlertChannelType;
  targetUrl: string;
  cooldownSec: number;
  enabled: boolean;
  lastAlertAt: number | null;
  createdAt: number;
  recentDeliveries: Array<{
    id: number;
    eventType: string;
    statusCode: number | null;
    ok: boolean;
    errorMessage: string | null;
    createdAt: number;
  }>;
}

export interface WorkspaceMemberItem {
  id: number;
  userId: number;
  name: string;
  email: string;
  role: WorkspaceRole;
  createdAt: number;
}

export interface ApiKeyItem {
  id: number;
  name: string;
  prefix: string;
  scopes: string;
  lastUsedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
}

export interface AuditLogItem {
  id: number;
  actorName: string;
  action: string;
  details: string;
  createdAt: number;
}

export interface DashboardSummary {
  totalMonitors: number;
  upMonitors: number;
  downMonitors: number;
  softFailMonitors: number;
  maintenanceMonitors: number;
  activeIncidents: number;
  uptime30d: number;
  p95LatencyMs: number;
  mttrSec: number;
}

export interface PublicStatusPayload {
  workspaceName: string;
  slug: string;
  title: string;
  overall: "operational" | "degraded" | "outage";
  components: Array<{
    id: number;
    name: string;
    state: MonitorState;
    uptime90d: number;
    lastLatencyMs: number | null;
    rollups: DailyRollup[];
  }>;
  activeIncidents: IncidentItem[];
  recentIncidents: IncidentItem[];
  updatedAt: number;
}
