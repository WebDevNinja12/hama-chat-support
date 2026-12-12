const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { generateToken } = require('../middleware/auth');

const router = express.Router();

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

/**
 * GET /api/admin/central-sso?exp=&nonce=&sig=
 * Central portal SSO → staff JWT → /dashboard?sso_token=...
 */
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

    // Prefer admin user
    let user = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
    if (!user) {
      user = db.prepare('SELECT * FROM users ORDER BY id ASC LIMIT 1').get();
    }

    // Optional bootstrap from env
    if (!user && process.env.ADMIN_PASSWORD) {
      const id = uuidv4();
      const username = (process.env.ADMIN_USERNAME || 'admin').trim();
      const name = process.env.ADMIN_NAME || 'Hama Admin';
      const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10);
      db.prepare(
        `INSERT INTO users (id, username, name, role, password_hash, online) VALUES (?, ?, ?, 'admin', ?, 1)`
      ).run(id, username, name, hash);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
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
    return res.redirect(302, '/dashboard?' + q.toString());
  } catch (err) {
    console.error('[central-sso]', err);
    return res.status(500).json({ error: err.message || 'SSO failed' });
  }
});

module.exports = router;
