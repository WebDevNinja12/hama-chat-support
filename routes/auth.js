const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { generateToken, authRequired } = require('../middleware/auth');
const sso = require('../utils/sso');
const { assertSupportNotLocked } = require('../utils/portal-lock');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many login attempts, please try again later' }
});

function frontendBase() {
  return (process.env.FRONTEND_URL || process.env.PUBLIC_URL || '').replace(/\/$/, '') || '';
}

function dashboardRedirect(query) {
  const base = frontendBase();
  const path = base ? base + '/dashboard.html' : '/dashboard';
  return path + (query ? (query.startsWith('?') ? query : '?' + query) : '');
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqual(a, b) {
  try {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function findUserByUsername(username) {
  const u = String(username || '').trim();
  if (!u) return null;
  try {
    return db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)').get(u);
  } catch (_) {
    return db.prepare('SELECT * FROM users WHERE username = ?').get(u);
  }
}

router.post('/emergency-reset', loginLimiter, (req, res) => {
  try {
    const expected = process.env.EMERGENCY_RESET_SECRET || process.env.JWT_SECRET;
    if (!expected || expected.length < 8) {
      return res.status(503).json({ error: 'Emergency reset not configured (set JWT_SECRET)' });
    }
    const { secret, username, password } = req.body || {};
    if (!secret || secret !== expected) {
      return res.status(403).json({ error: 'Invalid reset secret' });
    }
    const newPass = String(password || process.env.ADMIN_PASSWORD || 'hama123');
    if (newPass.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    const uname = String(username || process.env.ADMIN_USERNAME || 'admin').trim();
    const hash = bcrypt.hashSync(newPass, 10);
    let user = findUserByUsername(uname);
    if (!user) {
      db.prepare(
        'INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)'
      ).run(uname, hash, 'System Admin', 'admin');
      return res.json({ success: true, message: 'Admin created', username: uname });
    }
    db.prepare('UPDATE users SET password_hash = ?, role = ? WHERE id = ?').run(hash, 'admin', user.id);
    res.json({ success: true, message: 'Password reset', username: uname });
  } catch (err) {
    console.error('emergency-reset', err.message);
    res.status(500).json({ error: err.message || 'Reset failed' });
  }
});

router.get('/central-sso', async (req, res) => {
  try {
    const lock = await assertSupportNotLocked();
    if (lock.locked) {
      return res.status(403).json({ error: lock.message });
    }
    const secret = process.env.ADMIN_SERVICE_KEY;
    if (!secret) {
      return res.status(500).json({ error: 'ADMIN_SERVICE_KEY not configured on Support' });
    }
    const exp = String(req.query.exp || '');
    const nonce = String(req.query.nonce || '');
    const sig = String(req.query.sig || '');
    if (!exp || !sig) {
      return res.status(401).json({ error: 'Missing token' });
    }
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || Date.now() > expNum + 2 * 60 * 1000) {
      return res.status(401).json({ error: 'Token expired' });
    }
    const payload = nonce ? `${exp}.${nonce}` : exp;
    const expected = sign(payload, secret);
    if (!safeEqual(expected, sig) && !safeEqual(sign(exp, secret), sig)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }
    let user = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
    if (!user) user = db.prepare('SELECT * FROM users ORDER BY id ASC LIMIT 1').get();
    if (!user) return res.status(500).json({ error: 'No staff user' });
    db.prepare('UPDATE users SET online = 1 WHERE id = ?').run(user.id);
    const token = generateToken(user);
    const q = new URLSearchParams({
      sso_token: token,
      sso_user: JSON.stringify({
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        email: user.email || null
      })
    });
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, dashboardRedirect(q.toString()));
  } catch (err) {
    return res.status(500).json({ error: err.message || 'SSO failed' });
  }
});

router.get('/sso/providers', (req, res) => {
  res.json({ enabled: sso.enabled(), providers: sso.providers(), passwordLogin: process.env.SSO_PASSWORD_LOGIN !== '0' });
});

router.get('/sso/:provider', loginLimiter, (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!['google', 'microsoft'].includes(provider)) return res.status(400).send('Unknown SSO provider');
  const url = sso.authUrl(provider);
  if (!url) return res.status(503).send('SSO provider not configured');
  res.redirect(url);
});

router.get('/sso/callback', loginLimiter, async (req, res) => {
  try {
    const lock = await assertSupportNotLocked();
    if (lock.locked) {
      return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent(lock.message)));
    }
    const { code, state, error, error_description } = req.query || {};
    if (error) return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent(String(error_description || error))));
    if (!code || !state) return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent('Missing code')));
    const provider = sso.consumeState(String(state));
    if (!provider) return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent('Session expired')));
    const result = await sso.completeLogin(provider, String(code));
    const q = new URLSearchParams({ sso_token: result.token, sso_user: JSON.stringify(result.user) });
    return res.redirect(dashboardRedirect(q.toString()));
  } catch (err) {
    return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent(err.message || 'SSO failed')));
  }
});

router.post('/login', loginLimiter, async (req, res) => {
  const lock = await assertSupportNotLocked();
  if (lock.locked) {
    return res.status(403).json({ error: lock.message });
  }
  if (process.env.SSO_PASSWORD_LOGIN === '0' && sso.enabled()) {
    return res.status(403).json({ error: 'Password login is disabled. Use company SSO.' });
  }
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  const user = findUserByUsername(username);
  if (!user || !user.password_hash || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  try {
    db.prepare('UPDATE users SET online = 1 WHERE id = ?').run(user.id);
  } catch (_) {}
  const token = generateToken(user);
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      email: user.email || null
    }
  });
});

router.post('/logout', authRequired, (req, res) => {
  try {
    db.prepare('UPDATE users SET online = 0 WHERE id = ?').run(req.user.id);
  } catch (_) {}
  res.json({ success: true });
});

router.get('/me', authRequired, (req, res) => {
  res.json({ user: req.user });
});

router.post('/change-password', authRequired, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current password and new password required' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(newPassword, 10), user.id);
  res.json({ success: true, message: 'Password updated successfully' });
});

module.exports = router;
