# PulseWatch — Architecture & Build Spec

## Intent
Edge uptime monitoring, incident response, and public status page platform built 100% on Cloudflare (React + Vite + TypeScript frontend via Workers Static Assets, Hono API + Cron Trigger Worker, Cloudflare D1 SQLite database).

## Core Modules
1. **Multi-Tenant Auth & RBAC:** Salted PBKDF2-SHA256 passwords, opaque D1-hashed HTTP-only sessions, workspaces with `owner | admin | engineer | viewer` roles, and scoped SHA-256-hashed CI/CD API keys (`pw_live_...`).
2. **Monitors & SSRF-Safe Checker:** HTTP GET/HEAD/POST checks, status code & keyword assertions, timeout enforcement, maintenance windows, and strict SSRF blocking (localhost, private IPv4/IPv6, link-local metadata endpoints).
3. **Anti-Flap State Machine & Incidents:** `UP → SOFT_FAIL (1/2) → DOWN` prevents false-positive paging. Confirmed outages auto-open incidents, record `incident_updates`, compute MTTD/MTTR, and export Markdown post-mortems.
4. **Alerts & Public Status:** Slack/Discord/HMAC-SHA256 signed webhooks with cooldown deduplication; unauthenticated shareable status pages at `/status/:slug` with 90-day uptime bars.
5. **Analytics & Reports:** p50/p95/p99 latency percentiles, 30d/90d uptime %, daily rollups, and CSV SLA report export.
