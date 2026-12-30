const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { generateToken, authRequired } = require('../middleware/auth');
const sso = require('../utils/sso');
const ssoStore = require('../utils/sso_store');
const { assertSupportNotLocked } = require('../utils/portal-lock');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many login attempts, please try again later' },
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

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === '1';
  const parts = [
    `agent_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${12 * 60 * 60}`,
  ];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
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

function isDisabled(user) {
  return user && (Number(user.disabled) === 1 || user.disabled === true);
}

/** Emergency admin password reset — requires EMERGENCY_RESET_SECRET (not JWT_SECRET). */
router.post('/emergency-reset', loginLimiter, (req, res) => {
  try {
    const expected = process.env.EMERGENCY_RESET_SECRET;
    if (!expected || expected.length < 16) {
      return res.status(503).json({
        error: 'Emergency reset disabled. Set EMERGENCY_RESET_SECRET (min 16 chars).',
      });
    }
    const { secret, username, password } = req.body || {};
    if (!secret || !safeEqual(secret, expected)) {
      return res.status(403).json({ error: 'Invalid reset secret' });
    }
    if (!password || String(password).length < 10) {
      return res.status(400).json({
        error: 'password required in body, minimum 10 characters (no default password)',
      });
    }
    const newPass = String(password);
    const uname = String(username || process.env.ADMIN_USERNAME || 'admin').trim();
    const hash = bcrypt.hashSync(newPass, 12);
    let user = findUserByUsername(uname);
    if (!user) {
      db.prepare(
        'INSERT INTO users (username, password_hash, name, role, disabled) VALUES (?, ?, ?, ?, 0)'
      ).run(uname, hash, 'System Admin', 'admin');
      return res.json({ success: true, message: 'Admin created', username: uname });
    }
    db.prepare('UPDATE users SET password_hash = ?, role = ?, disabled = 0 WHERE id = ?').run(
      hash,
      'admin',
      user.id
    );
    res.json({ success: true, message: 'Password reset', username: uname });
  } catch (err) {
    console.error('emergency-reset', err.message);
    res.status(500).json({ error: err.message || 'Reset failed' });
  }
});

function finishSsoRedirect(res, user) {
  if (isDisabled(user)) {
    return res.redirect(
      dashboardRedirect('sso_error=' + encodeURIComponent('Account disabled'))
    );
  }
  db.prepare('UPDATE users SET online = 1 WHERE id = ?').run(user.id);
  const token = generateToken(user);
  setSessionCookie(res, token);
  const code = ssoStore.putOnceCode(token, {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    email: user.email || null,
  });
  res.set('Cache-Control', 'no-store');
  return res.redirect(302, dashboardRedirect('sso=1&code=' + encodeURIComponent(code)));
}

/** Exchange one-time SSO code for token (DB-backed; multi-instance safe). */
router.post('/sso-exchange', loginLimiter, (req, res) => {
  const code = String((req.body && req.body.code) || '');
  const entry = ssoStore.consumeOnceCode(code);
  if (!entry) {
    return res.status(401).json({ error: 'Invalid or expired code' });
  }
  setSessionCookie(res, entry.token);
  return res.json({ token: entry.token, user: entry.user });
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

    const claimEmail = String(req.query.email || '').toLowerCase().trim();
    let user = null;
    if (claimEmail) {
      try {
        user = db.prepare('SELECT * FROM users WHERE lower(email) = ? LIMIT 1').get(claimEmail);
      } catch (_) {}
      if (!user) {
        try {
          user = db.prepare('SELECT * FROM users WHERE lower(username) = ? LIMIT 1').get(claimEmail);
        } catch (_) {}
      }
    }
    if (!user) {
      user = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
    }
    if (!user) {
      return res.status(500).json({
        error: 'No staff user. Seed an admin; do not rely on implicit first-user promotion.',
      });
    }
    if (isDisabled(user)) {
      return res.status(403).json({ error: 'Account disabled' });
    }
    return finishSsoRedirect(res, user);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'SSO failed' });
  }
});

router.get('/sso/providers', (req, res) => {
  res.json({
    enabled: sso.enabled(),
    providers: sso.providers(),
    passwordLogin: process.env.SSO_PASSWORD_LOGIN !== '0',
  });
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
    if (error)
      return res.redirect(
        dashboardRedirect('sso_error=' + encodeURIComponent(String(error_description || error)))
      );
    if (!code || !state)
      return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent('Missing code')));
    const provider = sso.consumeState(String(state));
    if (!provider)
      return res.redirect(dashboardRedirect('sso_error=' + encodeURIComponent('Session expired')));
    const result = await sso.completeLogin(provider, String(code));
    const user = {
      id: result.user.id,
      username: result.user.username,
      name: result.user.name,
      role: result.user.role,
      email: result.user.email || null,
    };
    setSessionCookie(res, result.token);
    const once = ssoStore.putOnceCode(result.token, user);
    return res.redirect(302, dashboardRedirect('sso=1&code=' + encodeURIComponent(once)));
  } catch (err) {
    return res.redirect(
      dashboardRedirect('sso_error=' + encodeURIComponent(err.message || 'SSO failed'))
    );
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
  if (isDisabled(user)) {
    return res.status(403).json({ error: 'Account disabled' });
  }
  try {
    db.prepare('UPDATE users SET online = 1 WHERE id = ?').run(user.id);
  } catch (_) {}
  const token = generateToken(user);
  setSessionCookie(res, token);
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      email: user.email || null,
    },
  });
});

router.post('/logout', authRequired, (req, res) => {
  try {
    db.prepare('UPDATE users SET online = 0 WHERE id = ?').run(req.user.id);
  } catch (_) {}
  res.append('Set-Cookie', 'agent_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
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
  if (newPassword.length < 10) {
    return res.status(400).json({ error: 'New password must be at least 10 characters' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    bcrypt.hashSync(newPassword, 12),
    user.id
  );
  res.json({ success: true, message: 'Password updated successfully' });
});

module.exports = router;
