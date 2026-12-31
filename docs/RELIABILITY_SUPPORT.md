# Support chat reliability

## Platform
- Host: Render (long-lived Node + Socket.io)
- Free tier sleeps — conversations can drop; use paid instance for production

## Changes in this pass
1. `lib/process-guards.js` — uncaughtException exits for platform restart; logs unhandledRejection; SIGTERM
2. Socket.IO `maxHttpBufferSize` 100kb, pingInterval/Timeout
3. Soft `MAX_SOCKETS` (default 500) load shed
4. `/api/health?db=1` probes DB
5. Avoid logging generated admin passwords

## Env
- JWT_SECRET (required prod)
- CORS_ORIGINS / FRONTEND_URL
- ADMIN_SERVICE_KEY
- Prefer DATABASE_URL (Postgres) over ephemeral SQLite on free disk

## Verify
curl -sS "$API/api/health?db=1"

## Remaining risks
- Single process — horizontal scale needs Redis adapter
- SQLite on ephemeral disk loses data on redeploy without persistent disk or Postgres
