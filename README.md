# Hama Enterprise Ng — Live Chat Support

Node.js + Express + Socket.io chat for **Hama Enterprise Ng** (RC 8827959): painting, interior and exterior design.

**Architecture:** API on Render (this repo root) · optional static UI on Vercel (`frontend/`) · data in `DATA_DIR` and/or `DATABASE_URL` (Neon / Vercel Postgres).

## Security (production)

| Control | Behaviour |
|---------|-----------|
| `JWT_SECRET` | **Required** in production (min 16 chars). Process exits if missing. |
| CORS | Only origins listed in `CORS_ORIGINS` / `FRONTEND_URL`. No `*`. Unknown origins rejected. |
| Session | HttpOnly `agent_session` cookie + Bearer JWT |
| Emergency reset | `EMERGENCY_RESET_SECRET` only (never `JWT_SECRET`) |
| Passwords | Minimum **10** characters; no hardcoded production default |
| SSO codes | Stored in DB (`sso_once_codes` / `sso_oauth_states`) — multi-instance safe |
| Portal service key | `x-admin-service-key: ADMIN_SERVICE_KEY` |

### CSP residual risk

The **embeddable widget** is loaded on third-party sites, so the API cannot enforce a strict Content-Security-Policy on host pages. Helmet CSP is intentionally not forced on the API (`contentSecurityPolicy: false`) so JSON + Socket.io clients are not broken. Residual risks:

- Host pages that embed the widget should set their own CSP (`script-src` limited to your Vercel origin).
- Prefer loading `widget.js` only from your known frontend origin.
- Dashboard (first-party) can use stricter browser defaults; API responses remain JSON.

## Features

- Customer widget (privacy consent, quick replies, offline call-back)
- Bot from Q&A + documents (optional Anthropic)
- Agent dashboard (take over, notes, resolve)
- Documents, instructions, privacy guard
- Staff alerts (Resend/Brevo), ratings, spam protection
- Enterprise portal hooks: list / revoke agents

## Quick start

```bash
npm install
cp .env.example .env   # set JWT_SECRET, CORS_ORIGINS, ADMIN_PASSWORD
ADMIN_PASSWORD='your-long-password' npm run seed
npm start
```

- Health: `GET /api/health`
- Dashboard: configure `FRONTEND_URL` or use `/dashboard`
- Widget: `<script src="https://YOUR_FRONTEND/widget.js" data-api="https://YOUR_API"></script>`

## Environment variables

| Variable | Purpose |
|----------|---------|
| `JWT_SECRET` | **Required** production (min 16) |
| `EMERGENCY_RESET_SECRET` | Dedicated reset secret (min 16) |
| `CORS_ORIGINS` / `FRONTEND_URL` | Allowed browser origins |
| `PUBLIC_URL` | Public API URL (alerts, SSO callback) |
| `SUPPORT_API_URL` | Frontend env pointing at this API |
| `ADMIN_SERVICE_KEY` | Portal ↔ Support shared key |
| `ADMIN_PASSWORD` | Bootstrap only (min 10); never a code default |
| `DATA_DIR` | SQLite + uploads (e.g. `/var/data`) |
| `DATABASE_URL` | Postgres (Neon/Supabase) |
| `CHAT_RETENTION_DAYS` | Auto-delete old chats (0 = keep) |
| `EMAIL_*` / `ALERT_EMAILS` | Staff alerts |
| `ANTHROPIC_API_KEY` | Optional AI replies |

## Enterprise portal API

Base: `SUPPORT_API_URL` (this API). Header: `x-admin-service-key: <ADMIN_SERVICE_KEY>`

```http
GET  /api/enterprise/users
GET  /api/admin/enterprise/users   # alias
POST /api/enterprise/users
     { "email": "agent@company.com", "action": "REVOKE" | "REACTIVATE" }
```

## Ops

### Health

`GET /api/health` → `{ status: "ok", company, time }`

### Retention

Set `CHAT_RETENTION_DAYS` (e.g. `90`). A hourly job deletes older chats/messages when enabled.

### Alerts

```
EMAIL_PROVIDER=resend
EMAIL_API_KEY=re_xxx
EMAIL_FROM=Support <you@domain.com>
ALERT_EMAILS=ops@company.com
PUBLIC_URL=https://your-api.onrender.com
```

Test: `POST /api/ops/alerts/test` (admin session).

### Multi-instance SSO

OAuth `state` and one-time dashboard codes are written to the database so any Render instance can complete the login.

## Go-live checklist

1. Strong `JWT_SECRET` + `EMERGENCY_RESET_SECRET`  
2. `CORS_ORIGINS` = exact Vercel origin(s)  
3. `ADMIN_PASSWORD` only via env/seed — change after first login  
4. `DATA_DIR` disk and/or `DATABASE_URL`  
5. `ALERT_EMAILS` + email API  
6. `ADMIN_SERVICE_KEY` matched on portal  
7. Embed widget with `data-api` / `SUPPORT_API_URL`  
8. Test login, SSO, complaint, offline call-back, agent revoke  
