const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { generateToken, authRequired } = require('../middleware/auth');
const sso = require('../utils/sso');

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

router.get('/central-sso', (req, res) => {
  try {
    const secret = process.env.ADMIN_SERVICE_KEY;
    if (!secret) {
      return res.status(500).json({ error: 'ADMIN_SERVICE_KEY not configured on Support' });
    }

    const exp = String(req.query.exp || '');
    const nonce = String(req.query.nonce || '');
    const sig = String(req.query.sig || '');

    if (!exp || !sig) {
      return res.status(401).json({ error: 'Missing token — open Support again from the portal' });
    }

    const expNum = Number(exp);
    if (!Number.isFinite(expNum)) {
      return res.status(401).json({ error: 'Invalid token' });
    }
    if (Date.now() > expNum + 2 * 60 * 1000) {
      return res.status(401).json({ error: 'Token expired — open Support again from the portal' });
    }

    const payload = nonce ? `${exp}.${nonce}` : exp;
    const expected = sign(payload, secret);
    if (!safeEqual(expected, sig)) {
      const legacy = sign(exp, secret);
      if (!safeEqual(legacy, sig)) {
        return res.status(401).json({
          error: 'Invalid signature — ADMIN_SERVICE_KEY on portal and Support must match'
        });
      }
    }

    let user = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
    if (!user) {
      user = db.prepare('SELECT * FROM users ORDER BY id ASC LIMIT 1').get();
    }

    if (!user && process.env.ADMIN_PASSWORD) {
      const username = (process.env.ADMIN_USERNAME || 'admin').trim();
      const name = process.env.ADMIN_NAME || 'Hama Admin';
      const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10);
      try {
        db.prepare(
          `INSERT INTO users (username, name, role, password_hash, online) VALUES (?, ?, 'admin', ?, 1)`
        ).run(username, name, hash);
      } catch (_) {}
      user = findUserByUsername(username);
    }

    if (!user) {
      return res.status(500).json({
        error: 'No staff user in Support database. Seed an admin or set ADMIN_PASSWORD.'
      });
    }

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

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    return res.redirect(302, dashboardRedirect(q.toString()));
  } catch (err) {
    console.error('[central-sso]', err);
    return res.status(500).json({ error: err.message || 'SSO failed' });
  }
});

router.get('/sso/providers', (req, res) => {
  res.json({
    enabled: sso.enabled(),
    providers: sso.providers(),
    passwordLogin: process.env.SSO_PASSWORD_LOGIN !== '0'
  });
});

router.get('/sso/:provider', loginLimiter, (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!['google', 'microsoft'].includes(provider)) {
    return res.status(400).send('Unknown SSO provider');
  }
  const url = sso.authUrl(provider);
  if (!url) {
    return res.status(503).send('This SSO provider is not configured.');
  }
  res.redirect(url);
});

router.get('/sso/callback', loginLimiter, async (req, res) => {
  try {
    const { code, state, error, error_description } = req.query || {};
    if (error) {
      const msg = encodeURIComponent(String(error_description || error));
      return res.redirect(dashboardRedirect('sso_error=' + msg));
    }
    if (!code || !state) {
      return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent('Missing code from identity provider')));
    }
    const provider = sso.consumeState(String(state));
    if (!provider) {
      return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent('Login session expired. Try again.')));
    }
    const result = await sso.completeLogin(provider, String(code));
    const q = new URLSearchParams({
      sso_token: result.token,
      sso_user: JSON.stringify(result.user)
    });
    return res.redirect(dashboardRedirect(q.toString()));
  } catch (err) {
    console.error('SSO callback error', err.message);
    return res.redirect(
      dashboardRedirect('sso_error=' + encodeURIComponent(err.message || 'SSO login failed'))
    );
  }
});

router.post('/login', loginLimiter, (req, res) => {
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
  db.prepare('UPDATE users SET online = 0 WHERE id = ?').run(req.user.id);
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

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
  res.json({ success: true, message: 'Password updated successfully' });
});

module.exports = router;
