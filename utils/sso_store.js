/**
 * Durable SSO state + one-time codes for multi-instance (Render) deploys.
 * Uses Postgres/SQLite via db.js. Optional REDIS_URL for codes if set later.
 */
const crypto = require('crypto');
const db = require('../db');

function ensureTables() {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sso_oauth_states (
        state TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        exp_ms BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sso_once_codes (
        code TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        user_json TEXT NOT NULL,
        exp_ms BIGINT NOT NULL
      );
    `);
  } catch (e) {
    console.error('[sso_store] ensureTables', e.message);
  }
  // opportunistic prune
  try {
    const now = Date.now();
    db.prepare('DELETE FROM sso_oauth_states WHERE exp_ms < ?').run(now);
    db.prepare('DELETE FROM sso_once_codes WHERE exp_ms < ?').run(now);
  } catch (_) {}
}

ensureTables();

function putOAuthState(provider, ttlMs = 10 * 60 * 1000) {
  ensureTables();
  const state = crypto.randomBytes(24).toString('hex');
  const exp = Date.now() + ttlMs;
  db.prepare(
    'INSERT INTO sso_oauth_states (state, provider, exp_ms) VALUES (?, ?, ?)'
  ).run(state, provider, exp);
  return state;
}

function consumeOAuthState(state) {
  ensureTables();
  const row = db.prepare('SELECT * FROM sso_oauth_states WHERE state = ?').get(String(state || ''));
  if (row) {
    try {
      db.prepare('DELETE FROM sso_oauth_states WHERE state = ?').run(state);
    } catch (_) {}
  }
  if (!row || Number(row.exp_ms) < Date.now()) return null;
  return row.provider;
}

function putOnceCode(token, user, ttlMs = 60_000) {
  ensureTables();
  const code = crypto.randomBytes(24).toString('hex');
  const exp = Date.now() + ttlMs;
  db.prepare(
    'INSERT INTO sso_once_codes (code, token, user_json, exp_ms) VALUES (?, ?, ?, ?)'
  ).run(code, token, JSON.stringify(user || {}), exp);
  return code;
}

function consumeOnceCode(code) {
  ensureTables();
  const row = db.prepare('SELECT * FROM sso_once_codes WHERE code = ?').get(String(code || ''));
  if (row) {
    try {
      db.prepare('DELETE FROM sso_once_codes WHERE code = ?').run(code);
    } catch (_) {}
  }
  if (!row || Number(row.exp_ms) < Date.now()) return null;
  let user = {};
  try {
    user = JSON.parse(row.user_json || '{}');
  } catch (_) {}
  return { token: row.token, user };
}

module.exports = {
  putOAuthState,
  consumeOAuthState,
  putOnceCode,
  consumeOnceCode,
  ensureTables,
};
