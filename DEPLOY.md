# Split deploy: Frontend (Vercel) + API (Render) + DB (Vercel Postgres / Neon)

## Architecture

```
Browser  →  Vercel (static UI)  →  Render (Node + Socket.io API)  →  Postgres
              frontend/              server.js, routes/              DATABASE_URL
```

| Piece | Host |
|-------|------|
| `frontend/` (dashboard, widget, pages) | **Vercel** |
| API + Socket.io (`server.js`, `routes/`, …) | **Render** |
| Database | **Vercel Postgres** or **Neon** (`DATABASE_URL` on Render) |

Do **not** run Socket.io on Vercel serverless.

---

## 1. Database (Vercel Postgres or Neon)

1. Create Postgres (Vercel Storage or neon.tech).
2. Copy the connection string.

---

## 2. Backend on Render

**Root directory:** repository root (not `frontend/`).

**Build:** `npm install`  
**Start:** `npm start`

**Environment variables:**

```text
DATABASE_URL=postgresql://...your-vercel-or-neon...
JWT_SECRET=long-random-string
PUBLIC_URL=https://hama-chat-support.onrender.com
FRONTEND_URL=https://your-frontend.vercel.app
ADMIN_PASSWORD=hama123
```

Optional: `CORS_ORIGINS=https://your-frontend.vercel.app` (same as FRONTEND_URL is fine).

After deploy, `https://YOUR-RENDER.onrender.com/api/health` should return JSON.

---

## 3. Frontend on Vercel

1. Import the same GitHub repo in Vercel.
2. **Root Directory:** `frontend`
3. Framework: Other (static).
4. Edit these files **before or after** first deploy so they point at Render:

- `frontend/config.js` → `fallback` URL  
- `<meta name="hama-api-url" content="https://YOUR-RENDER.onrender.com"/>` in HTML files

5. Deploy.

Staff UI: `https://your-frontend.vercel.app/dashboard.html`  
Demo: `https://your-frontend.vercel.app/widget-demo.html`

---

## 4. Embed widget on any site

```html
<meta name="hama-api-url" content="https://YOUR-RENDER.onrender.com"/>
<script src="https://YOUR-VERCEL-URL/widget.js"></script>
```

Or:

```html
<script>
  window.HAMA_API_URL = 'https://YOUR-RENDER.onrender.com';
</script>
<script src="https://YOUR-VERCEL-URL/widget.js"></script>
```

---

## 5. SSO (optional)

Google/Microsoft redirect URI (must be Render):

```text
https://YOUR-RENDER.onrender.com/api/auth/sso/callback
```

After login, users are redirected to `FRONTEND_URL/dashboard.html`.

---

## Checklist

- [ ] `DATABASE_URL` on Render  
- [ ] `FRONTEND_URL` on Render = your Vercel URL  
- [ ] `frontend/config.js` + meta tags = your Render URL  
- [ ] Health check on Render works  
- [ ] Login on Vercel dashboard works  
- [ ] Widget opens and gets bot reply  
