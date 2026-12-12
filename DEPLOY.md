# Deploy: Render + Vercel/Neon database

## Important: where the app runs

This app uses **Socket.io** for live chat. That needs a **long-running Node server**.

| Piece | Where |
|-------|--------|
| Live chat server (Node + Socket.io) | **Render** (or Railway / Fly.io) |
| Database that survives restarts | **Neon** or **Vercel Postgres** (set `DATABASE_URL`) |
| Optional static landing page | Vercel |

**Do not host the full Socket.io server on Vercel serverless** — WebSockets are not supported the same way and chats will break.

---

## Recommended setup (best for you)

1. Keep the app on **Render** (as now).
2. Create a free Postgres on **[Neon](https://neon.tech)** (works great with Vercel accounts too).
3. Copy the connection string into Render:

```text
DATABASE_URL=postgresql://user:pass@ep-xxxx.neon.tech/neondb?sslmode=require
JWT_SECRET=long-random-string
PUBLIC_URL=https://hama-chat-support.onrender.com
```

4. Redeploy Render. On start, tables are created automatically when `DATABASE_URL` is set.
5. Log in, run **Seed** once if needed.

Data then lives in Neon/Postgres, not on Render’s temporary disk.

---

## Vercel Postgres

1. Vercel dashboard → Storage → Create Database → Postgres  
2. Copy `POSTGRES_URL` or `DATABASE_URL`  
3. Paste the **same** value into **Render** env as `DATABASE_URL`  
4. Redeploy the Render service  

The chat **server** still runs on Render; only the **database** is on Vercel/Neon.

---

## Env checklist

```text
DATABASE_URL=...          # Neon or Vercel Postgres
JWT_SECRET=...
PUBLIC_URL=https://your-render-url.onrender.com
ADMIN_PASSWORD=hama123    # first admin only
```

Optional SSO, email alerts, AI keys — see `.env.example`.

---

## UI

Staff dashboard: `/dashboard`  
Customer widget: load `/widget.js` on any site  
