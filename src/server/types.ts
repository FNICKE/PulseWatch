import type { PublicUser, WorkspaceMembership, WorkspaceRole } from "../shared/types";

export interface Env {
  DB: D1Database;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  BREVO_SMTP_LOGIN?: string;
  BREVO_SMTP_KEY?: string;
  BREVO_SMTP_HOST?: string;
  EMAIL_FROM?: string;
  OTP_PREVIEW_MODE?: string;
}

export interface Variables {
  user: PublicUser | null;
  workspace: WorkspaceMembership | null;
  sessionHash: string | null;
}

export type AppEnv = {
  Bindings: Env;
  Variables: Variables;
};

export interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  password_salt: string;
  created_at: number;
}

export interface MonitorRow {
  id: number;
  workspace_id: number;
  name: string;
  url: string;
  method: "GET" | "HEAD" | "POST";
  headers_json: string;
  interval_sec: number;
  timeout_ms: number;
  expected_status: number;
  keyword: string | null;
  is_paused: number;
  maintenance_until: number | null;
  maintenance_note: string | null;
  state: "UP" | "SOFT_FAIL" | "DOWN" | "PAUSED" | "MAINTENANCE";
  consec_fails: number;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string | null;
  last_checked_at: number | null;
  next_check_at: number;
  show_on_status: number;
  created_at: number;
}

export interface WorkspaceMemberCheckRow {
  id: number;
  name: string;
  slug: string;
  plan: "free" | "pro" | "team";
  status_page_title: string | null;
  status_page_public: number;
  created_at: number;
  role: WorkspaceRole;
}
