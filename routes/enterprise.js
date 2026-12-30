const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');

const router = express.Router();

function extractKey(req) {
  const h = req.headers['x-admin-service-key'] || '';
  if (h) return String(h).trim();
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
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

function requireServiceKey(req, res) {
  const expected = process.env.ADMIN_SERVICE_KEY || '';
  if (!expected || expected.length < 8) {
    res.status(503).json({ error: 'ADMIN_SERVICE_KEY not configured on Support' });
    return false;
  }
  const provided = extractKey(req);
  if (!provided || !safeEqual(provided, expected)) {
    res.status(401).json({ error: 'Invalid service key' });
    return false;
  }
  return true;
}

function mapUser(u) {
  const active = Number(u.disabled) !== 1;
  return {
    id: u.id,
    email: u.email || `${u.username}@support.local`,
    name: u.name || u.username,
    userId: u.username,
    username: u.username,
    role: u.role,
    online: !!u.online,
    isActive: active,
    status: active ? 'ACTIVE' : 'DISABLED',
  };
}

/** GET /api/enterprise/users — portal lists support agents */
router.get('/users', (req, res) => {
  if (!requireServiceKey(req, res)) return;
  try {
    const rows = db
      .prepare(
        'SELECT id, username, name, role, email, online, disabled FROM users ORDER BY username ASC'
      )
      .all();
    res.json({ users: rows.map(mapUser) });
  } catch (e) {
    // Fallback if disabled column missing on old DB
    try {
      const rows = db
        .prepare('SELECT id, username, name, role, email, online FROM users ORDER BY username ASC')
        .all();
      res.json({
        users: rows.map((u) => mapUser({ ...u, disabled: 0 })),
      });
    } catch (e2) {
      res.status(500).json({ error: e2.message || 'list failed' });
    }
  }
});

/** POST /api/enterprise/users — REVOKE | REACTIVATE */
router.post('/users', (req, res) => {
  if (!requireServiceKey(req, res)) return;
  try {
    const email = String((req.body && req.body.email) || '')
      .toLowerCase()
      .trim();
    const action = String((req.body && req.body.action) || 'REVOKE').toUpperCase();
    if (!email) {
      return res.status(400).json({ error: 'email required' });
    }
    const local = email.split('@')[0];
    let user =
      db.prepare('SELECT * FROM users WHERE lower(email) = ? LIMIT 1').get(email) ||
      db.prepare('SELECT * FROM users WHERE lower(username) = ? LIMIT 1').get(local);
    if (!user) {
      return res.json({ ok: true, message: 'no support user' });
    }
    if (action === 'REVOKE' || action === 'DISABLE') {
      const dead = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 12);
      try {
        db.prepare('UPDATE users SET password_hash = ?, online = 0, disabled = 1 WHERE id = ?').run(
          dead,
          user.id
        );
      } catch (_) {
        db.prepare('UPDATE users SET password_hash = ?, online = 0 WHERE id = ?').run(dead, user.id);
      }
      return res.json({ ok: true, message: `Support access revoked for ${user.username}` });
    }
    if (action === 'REACTIVATE' || action === 'ENABLE') {
      try {
        db.prepare('UPDATE users SET disabled = 0 WHERE id = ?').run(user.id);
      } catch (_) {}
      return res.json({
        ok: true,
        message:
          'Account re-enabled. Set a new password via emergency-reset or admin reset-password.',
      });
    }
    return res.status(400).json({ error: 'Unknown action. Use REVOKE or REACTIVATE.' });
  } catch (e) {
    res.status(500).json({ error: e.message || 'revoke failed' });
  }
});

module.exports = router;
