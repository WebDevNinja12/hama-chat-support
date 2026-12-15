# Hama Frontend (Vercel)

Static UI only. API + Socket.io run on **Render**.

## Setup

1. Open `config.js` (or the `<meta name="hama-api-url">` in each HTML file) and set your Render URL:

```js
var fallback = 'https://hama-chat-support.onrender.com';
```

2. Deploy this **`frontend/`** folder to Vercel:
   - Root Directory: `frontend`
   - Framework: Other

3. On Render, set:

```text
FRONTEND_URL=https://your-app.vercel.app
DATABASE_URL=...   # Vercel Postgres or Neon
PUBLIC_URL=https://hama-chat-support.onrender.com
JWT_SECRET=...
```

4. SSO redirect URI (Google/Microsoft):

```text
https://hama-chat-support.onrender.com/api/auth/sso/callback
```

After login, users are sent to `FRONTEND_URL/dashboard.html`.

## Embed widget on any website

```html
<meta name="hama-api-url" content="https://hama-chat-support.onrender.com"/>
<script src="https://YOUR-VERCEL-URL/widget.js"></script>
```
