# Manual one-time patches for server.js (if not already applied)

After pulling `lib/process-guards.js` and `routes/health.js`, apply these edits to `server.js`:

## 1. After dotenv
```js
require('dotenv').config();
require('./lib/process-guards').install();
```

## 2. Socket.IO options (inside `new Server(server, { ... })`)
```js
maxHttpBufferSize: 1e5,
pingInterval: 25000,
pingTimeout: 20000,
```

## 3. Mount health router (replace the inline `app.get('/api/health', ...)`)
```js
app.use('/api', require('./routes/health'));
```

## 4. Connection load-shed at start of `io.on('connection', ...)`
```js
const MAX_SOCKETS = Number(process.env.MAX_SOCKETS || 500);
if (io.engine.clientsCount > MAX_SOCKETS) {
  socket.emit('error', { message: 'Server is busy. Please try again shortly.' });
  socket.disconnect(true);
  return;
}
```

Redeploy on Render after merge.
