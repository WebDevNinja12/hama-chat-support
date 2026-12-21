const jwt = require('jsonwebtoken');
const db = require('../db');

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || String(secret).length < 16) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be set to a strong value (min 16 chars) in production');
    }
    // Dev-only: refuse signing with a known default — use ephemeral process secret
    if (!global.__hamaDevJwt) {
      global.__hamaDevJwt = require('crypto').randomBytes(32).toString('hex');
      console.warn('[auth] JWT_SECRET unset — using ephemeral secret (dev only; tokens reset on restart)');
    }
    return global.__hamaDevJwt;
  }
  return secret;
}

function generateToken(user) {
  const JWT_SECRET = getJwtSecret();
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role, name: user.name },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
}

function readBearerOrCookie(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7);
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/(?:^|;\s*)agent_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function authRequired(req, res, next) {
  const token = readBearerOrCookie(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const payload = jwt.verify(token, getJwtSecret());
    const user = db.prepare('SELECT id, username, name, role, online FROM users WHERE id = ?').get(payload.id);
    if (!user) return res.status(401).json({ error: 'User not found' });
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function adminRequired(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

function socketAuth(socket, next) {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token;
  if (!token) {
    socket.user = null;
    return next();
  }
  try {
    const payload = jwt.verify(token, getJwtSecret());
    const user = db.prepare('SELECT id, username, name, role FROM users WHERE id = ?').get(payload.id);
    if (!user) return next(new Error('User not found'));
    socket.user = user;
    next();
  } catch (err) {
    next(new Error('Invalid token'));
  }
}

module.exports = {
  generateToken,
  authRequired,
  adminRequired,
  socketAuth,
  getJwtSecret,
};
