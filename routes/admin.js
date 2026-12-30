const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { authRequired, adminRequired } = require('../middleware/auth');
const instructions = require('../utils/instructions');
const documents = require('../utils/documents');
const store = require('../utils/store_extra');

const router = express.Router();
router.use(authRequired);

const MIN_PASSWORD = 10;

router.get('/agents', adminRequired, (req, res) => {
  try {
    res.json(
      db
        .prepare(
          'SELECT id, username, name, role, online, disabled, created_at FROM users ORDER BY role DESC, name'
        )
        .all()
    );
  } catch (_) {
    res.json(
      db.prepare('SELECT id, username, name, role, online, created_at FROM users ORDER BY role DESC, name').all()
    );
  }
});

router.post('/agents', adminRequired, (req, res) => {
  const { username, password, name, role } = req.body || {};
  if (!username || !password || !name)
    return res.status(400).json({ error: 'username, password and name required' });
  if (password.length < MIN_PASSWORD)
    return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters` });
  try {
    const hash = bcrypt.hashSync(password, 12);
    const result = db
      .prepare(
        'INSERT INTO users (username, password_hash, name, role, disabled) VALUES (?, ?, ?, ?, 0)'
      )
      .run(username.trim(), hash, name.trim(), role || 'agent');
    res.status(201).json({
      id: result.lastInsertRowid,
      username,
      name,
      role: role || 'agent',
    });
  } catch (err) {
    if (String(err.message).includes('UNIQUE'))
      return res.status(409).json({ error: 'Username already exists' });
    // retry without disabled column
    try {
      const hash = bcrypt.hashSync(password, 12);
      const result = db
        .prepare('INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)')
        .run(username.trim(), hash, name.trim(), role || 'agent');
      res.status(201).json({
        id: result.lastInsertRowid,
        username,
        name,
        role: role || 'agent',
      });
    } catch (e2) {
      throw e2;
    }
  }
});

router.post('/agents/:id/reset-password', adminRequired, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { newPassword } = req.body || {};
  if (!newPassword || newPassword.length < MIN_PASSWORD)
    return res.status(400).json({ error: `New password must be at least ${MIN_PASSWORD} characters` });
  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'Agent not found' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    bcrypt.hashSync(newPassword, 12),
    id
  );
  res.json({ success: true, message: `Password for ${target.username} has been reset` });
});

router.delete('/agents/:id', adminRequired, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  const result = db.prepare('DELETE FROM users WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: 'Agent not found' });
  res.json({ success: true });
});

router.get('/knowledge', (req, res) => {
  res.json(db.prepare('SELECT * FROM knowledge_base ORDER BY priority DESC, category, id').all());
});

router.post('/knowledge', adminRequired, (req, res) => {
  const { category, keywords, question, answer, priority } = req.body || {};
  if (!category || !keywords || !answer)
    return res.status(400).json({ error: 'category, keywords and answer required' });
  const result = db
    .prepare(
      `INSERT INTO knowledge_base (category, keywords, question, answer, priority) VALUES (?, ?, ?, ?, ?)`
    )
    .run(category, keywords, question || null, answer, priority || 0);
  if (question) store.resolveUnansweredMatching(question);
  res.status(201).json({ id: result.lastInsertRowid });
});

router.delete('/knowledge/:id', adminRequired, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const result = db.prepare('DELETE FROM knowledge_base WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: 'Not found' });
  res.json({ success: true });
});

router.get('/settings', (req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = {};
  rows.forEach((r) => {
    settings[r.key] = r.value;
  });
  res.json(settings);
});

router.put('/settings', adminRequired, (req, res) => {
  const allowed = [
    'greeting',
    'company_name',
    'working_hours',
    'contact_email',
    'contact_phone',
    'privacy_text',
    'privacy_url',
    'whatsapp_number',
    'whatsapp_prefill',
    'uploads_enabled',
  ];
  const updates = req.body || {};
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const key of allowed) {
    if (updates[key] !== undefined) stmt.run(key, String(updates[key]));
  }
  res.json({ success: true });
});

router.get('/instructions', adminRequired, (req, res) => {
  res.json({
    text: instructions.getInstructions(),
    defaultText: instructions.getDefault(),
    aiEnabled: documents.aiEnabled(),
    note: documents.aiEnabled()
      ? 'These instructions are sent to the AI with every AI reply. Fixed safety rules are always appended in code.'
      : 'Instructions only apply when AI replies are ON (set ANTHROPIC_API_KEY).',
  });
});

router.put('/instructions', adminRequired, (req, res) => {
  const result = instructions.saveInstructions(req.body && req.body.text);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({ success: true });
});

router.post('/instructions/restore', adminRequired, (req, res) => {
  res.json({ success: true, text: instructions.restoreDefault().text });
});

router.get('/stats', (req, res) => {
  const chatsToday = db.prepare(`SELECT COUNT(*) as c FROM chats WHERE date(created_at) = date('now')`).get()
    .c;
  const totalChats = db.prepare('SELECT COUNT(*) as c FROM chats').get().c;
  const escalated = db
    .prepare(
      `SELECT COUNT(*) as c FROM chats WHERE status IN ('needs_attention', 'with_agent', 'resolved')`
    )
    .get().c;
  const resolved = db.prepare(`SELECT COUNT(*) as c FROM chats WHERE status = 'resolved'`).get().c;
  res.json({
    chatsToday,
    totalChats,
    escalated,
    resolved,
    escalationRate: totalChats ? Math.round((escalated / totalChats) * 100) : 0,
    newCallbacks: store.countNewCallbacks(),
  });
});

router.get('/chats', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
  const offset = parseInt(req.query.offset, 10) || 0;
  res.json(db.prepare('SELECT * FROM chats ORDER BY updated_at DESC LIMIT ? OFFSET ?').all(limit, offset));
});

router.get('/chats/:id/messages', (req, res) => {
  res.json(db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC').all(req.params.id));
});

router.delete('/chats/:id', adminRequired, (req, res) => {
  const id = req.params.id;
  db.prepare('DELETE FROM messages WHERE chat_id = ?').run(id);
  const result = db.prepare('DELETE FROM chats WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: 'Chat not found' });
  res.json({ success: true });
});

router.post('/chats/clear', adminRequired, (req, res) => {
  const chatCount = db.prepare('SELECT COUNT(*) as c FROM chats').get().c;
  const msgCount = db.prepare('SELECT COUNT(*) as c FROM messages').get().c;
  db.prepare('DELETE FROM messages').run();
  db.prepare('DELETE FROM chats').run();
  db.prepare('DELETE FROM offline_requests').run();
  res.json({ success: true, message: `Cleared ${chatCount} chats and ${msgCount} messages` });
});

router.post('/seed', adminRequired, (req, res) => {
  try {
    const results = [];
    const adminPassword = process.env.ADMIN_PASSWORD;
    const existingAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
    if (!existingAdmin) {
      if (!adminPassword || String(adminPassword).length < MIN_PASSWORD) {
        return res.status(400).json({
          error: 'ADMIN_PASSWORD env (min 10 chars) required to create admin — no default password',
        });
      }
      const hash = bcrypt.hashSync(String(adminPassword), 12);
      db.prepare(
        'INSERT INTO users (username, password_hash, name, role, disabled) VALUES (?, ?, ?, ?, 0)'
      ).run('admin', hash, 'System Admin', 'admin');
      results.push('Admin created from ADMIN_PASSWORD');
    } else if (req.body && req.body.resetAdminPassword) {
      if (!adminPassword || String(adminPassword).length < MIN_PASSWORD) {
        return res.status(400).json({
          error: 'Set ADMIN_PASSWORD (min 10) to reset — no hardcoded default',
        });
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(
        bcrypt.hashSync(String(adminPassword), 12),
        'admin'
      );
      results.push('Admin password reset from ADMIN_PASSWORD');
    } else results.push('Admin already exists');
    res.json({ success: true, messages: results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
