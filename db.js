const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
const docsPath = path.join(dataDir, 'documents');
if (!fs.existsSync(docsPath)) fs.mkdirSync(docsPath, { recursive: true });

const usePg = !!(process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('postgres'));

let db;

if (usePg) {
  console.log('Using Postgres (DATABASE_URL) — Neon / Vercel Postgres compatible');
  const pg = require('./db/pg_driver');
  pg.initSchema();
  db = {
    prepare: (sql) => pg.prepare(sql),
    exec: (sql) => pg.exec(sql)
  };
} else {
  console.log('Using SQLite in', dataDir);
  const { DatabaseSync } = require('node:sqlite');
  const dbPath = path.join(dataDir, 'hama_chat.db');
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA foreign_keys = ON;');
  db = sqlite;
}

function initSqliteSchema() {
  if (usePg) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'agent',
      email TEXT,
      sso_provider TEXT,
      sso_sub TEXT,
      online INTEGER DEFAULT 0,
      disabled INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      customer_name TEXT,
      customer_contact TEXT,
      contact_type TEXT,
      status TEXT DEFAULT 'bot',
      agent_id INTEGER,
      agent_name TEXT,
      is_complaint INTEGER DEFAULT 0,
      complaint_preview TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (agent_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      sender_type TEXT NOT NULL,
      sender_name TEXT,
      content TEXT NOT NULL,
      is_internal INTEGER DEFAULT 0,
      source_label TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (chat_id) REFERENCES chats(id)
    );
    CREATE TABLE IF NOT EXISTS knowledge_base (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      keywords TEXT NOT NULL,
      question TEXT,
      answer TEXT NOT NULL,
      priority INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS offline_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT,
      customer_name TEXT,
      contact TEXT,
      message TEXT,
      notified INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'file',
      filename TEXT,
      stored_path TEXT,
      text_content TEXT NOT NULL,
      char_count INTEGER DEFAULT 0,
      word_count INTEGER DEFAULT 0,
      created_by INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS document_passages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id INTEGER NOT NULL,
      idx INTEGER NOT NULL,
      text TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );
  `);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sso_oauth_states (
        state TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        exp_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sso_once_codes (
        code TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        user_json TEXT NOT NULL,
        exp_ms INTEGER NOT NULL
      );
    `);
  } catch (_) {}
  const alters = [
    'ALTER TABLE messages ADD COLUMN source_label TEXT',
    'ALTER TABLE chats ADD COLUMN is_complaint INTEGER DEFAULT 0',
    'ALTER TABLE chats ADD COLUMN complaint_preview TEXT',
    'ALTER TABLE users ADD COLUMN email TEXT',
    'ALTER TABLE users ADD COLUMN sso_provider TEXT',
    'ALTER TABLE users ADD COLUMN sso_sub TEXT',
    'ALTER TABLE users ADD COLUMN disabled INTEGER DEFAULT 0'
  ];
  for (const sql of alters) {
    try { db.exec(sql); } catch (_) {}
  }
}

function countUsers() {
  try {
    const row = db.prepare('SELECT COUNT(*) as c FROM users').get();
    if (!row) return 0;
    const n = row.c != null ? row.c : row.count;
    return Number(n) || 0;
  } catch (e) {
    console.error('countUsers failed:', e.message);
    return 0;
  }
}

function ensureAdmin() {
  const username = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
  const forceReset = process.env.RESET_ADMIN_PASSWORD === '1' || process.env.RESET_ADMIN_PASSWORD === 'true';
  const isLive = process.env.NODE_ENV === 'production' || !!process.env.RENDER;

  let admin;
  try {
    admin = db.prepare('SELECT * FROM users WHERE lower(username) = ?').get(username);
  } catch (_) {
    try {
      admin = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    } catch (e2) {
      console.error('Lookup admin failed:', e2.message);
      admin = null;
    }
  }

  function resolvePassword() {
    const p = process.env.ADMIN_PASSWORD;
    if (p && String(p).length >= 10) return String(p);
    if (isLive) {
      const crypto = require('crypto');
      const generated = crypto.randomBytes(18).toString('base64url');
      console.warn('[boot] ADMIN_PASSWORD unset — generated one-time admin password (log once):');
      console.warn('[boot] username=%s password=%s', username, generated);
      console.warn('[boot] Set ADMIN_PASSWORD for next deploy; remove RESET_ADMIN_PASSWORD after login.');
      return generated;
    }
    return null;
  }

  if (!admin) {
    const password = resolvePassword();
    if (!password) {
      console.warn('No admin user and ADMIN_PASSWORD not set (dev). Run: ADMIN_PASSWORD=... npm run seed');
      return;
    }
    const hash = bcrypt.hashSync(password, 12);
    console.log('No admin user — creating username:', username);
    try {
      try {
        db.prepare(
          'INSERT INTO users (username, password_hash, name, role, disabled) VALUES (?, ?, ?, ?, 0)'
        ).run(username, hash, process.env.ADMIN_NAME || 'System Admin', 'admin');
      } catch (_) {
        db.prepare(
          'INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)'
        ).run(username, hash, process.env.ADMIN_NAME || 'System Admin', 'admin');
      }
      console.log('Admin created. Username:', username);
    } catch (e) {
      console.error('Failed to create admin:', e.message);
    }
    return;
  }

  if (forceReset) {
    const password = process.env.ADMIN_PASSWORD;
    if (!password || String(password).length < 10) {
      console.error('RESET_ADMIN_PASSWORD=1 requires ADMIN_PASSWORD (min 10 chars). No default applied.');
      return;
    }
    try {
      const hash = bcrypt.hashSync(String(password), 12);
      try {
        db.prepare('UPDATE users SET password_hash = ?, role = ?, disabled = 0 WHERE id = ?').run(
          hash, 'admin', admin.id
        );
      } catch (_) {
        db.prepare('UPDATE users SET password_hash = ?, role = ? WHERE id = ?').run(hash, 'admin', admin.id);
      }
      console.log('RESET_ADMIN_PASSWORD=1 — admin password reset for:', username);
      console.log('Remove RESET_ADMIN_PASSWORD from env after you log in.');
    } catch (e) {
      console.error('Failed to reset admin password:', e.message);
    }
  }
}

function seedIfEmpty() {
  initSqliteSchema();

  let greeting;
  try {
    greeting = db.prepare('SELECT value FROM settings WHERE key = ?').get('greeting');
  } catch (_) {
    greeting = null;
  }

  if (!greeting) {
    try {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
        'greeting',
        'Welcome to Hama Enterprise Ng Support! How can we help you with your painting, interior or exterior design needs today?'
      );
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('company_name', 'Hama Enterprise Ng');
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('working_hours', 'Monday - Saturday: 8:00 AM - 6:00 PM WAT');
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('contact_email', 'support@hamaenterprise.ng');
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('contact_phone', '+234 XXX XXX XXXX');
    } catch (_) {}
  }

  const userCount = countUsers();
  console.log('Users in database:', userCount);
  ensureAdmin();
}

seedIfEmpty();

module.exports = db;
module.exports.usePg = usePg;
module.exports.dataDir = dataDir;
