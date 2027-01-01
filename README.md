# PulseWatch

Edge uptime monitoring, anti-flap incident response, HMAC-signed alerts, and public status pages — built 100% on **Cloudflare Workers**, **Hono**, **Cloudflare D1**, and **React + Vite + TypeScript**.

## Live Demo

- **App:** https://pulsewatch.rathodsachin0766.workers.dev
- **Public Status Page:** https://pulsewatch.rathodsachin0766.workers.dev/status/acme

> Demo login (Owner): `priya@acme.dev` / `demo123` · Viewer: `guest@acme.dev` / `demo123`

## Features

- **10 Full Pages:** Operations Overview (interactive area, donut, vertical & horizontal bar charts), Monitors & Check Rules, Incident War Room + Markdown Post-Mortems, Analytics & SLA Reports (error budget + CSV export), Edge Check Logs, Maintenance Windows, Alerts & Signed Webhooks, Team / RBAC / CI/CD API Keys, Workspace Settings & Security, and Public Status Pages (`/status/:slug`).
- **4 Live UI Themes:** Bold Swiss *(default)*, Obsidian Dark, Warm Editorial Light, and Midnight Cyber Ops — fully responsive (`xs`, `sm`, `md`, `lg`, `xl`) with `rem` units and a fixed static desktop sidebar.
- **Security Hardening:** Strict CSP/HSTS/X-Frame-Options headers, same-origin CSRF guard, PBKDF2-SHA256 password hashing, D1-hashed HTTP-only sessions, brute-force lockout (5 fails → 15m lock), signup rate limiting, active session revocation, SSRF URL protection, HMAC-SHA256 webhooks, and workspace RBAC (`owner`, `admin`, `engineer`, `viewer`).

## Project Structure

- `src/app/` — React + Vite + TypeScript frontend (PWA)
- `src/server/` — Hono API Worker, Cron check engine, auth & security middleware
- `src/shared/` — Shared TypeScript types, SSRF validator, and anti-flap state machine
- `migrations/` — Cloudflare D1 SQLite schema, 90-day rollup seed, and security tables

## Local Development

```powershell
npm.cmd install
npm.cmd run db:migrate:local
npm.cmd run dev
```

Demo accounts (password `demo123`): `priya@acme.dev` (Owner), `maya@acme.dev` (Admin), `rohan@acme.dev` (Engineer), `guest@acme.dev` (Viewer).

## Deploy to Cloudflare

```powershell
npx.cmd wrangler login
npx.cmd wrangler d1 create pulsewatch-db
# Update "database_id" in wrangler.jsonc
npm.cmd run db:migrate:remote
npm.cmd run deploy
```

## Verification

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```
