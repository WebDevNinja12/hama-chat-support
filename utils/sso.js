/**
 * Company SSO via Google and Microsoft (OAuth 2.0 / OIDC).
 * Enabled only when client id/secret env vars are set.
 * Restricts login to SSO_ALLOWED_DOMAINS (e.g. hamaenterprise.ng).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { generateToken } = require('../middleware/auth');

const states = new Map(); // state -> { provider, exp }

function publicUrl() {
  return (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/$/, '');
}

function callbackUrl() {
  return process.env.SSO_CALLBACK_URL || `${publicUrl()}/api/auth/sso/callback`;
}

function allowedDomains() {
  return String(process.env.SSO_ALLOWED_DOMAINS || '')
    .split(/[,;\s]+/)
    .map(d => d.trim().toLowerCase())
    .filter(Boolean);
}

function adminEmails() {
  return String(process.env.SSO_ADMIN_EMAILS || '')
    .split(/[,;\s]+/)
    .map(e => e.trim().toLowerCase())
    .filter(Boolean);
}

function googleEnabled() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function microsoftEnabled() {
  return !!(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);
}

function enabled() {
  return googleEnabled() || microsoftEnabled();
}

function providers() {
  const list = [];
  if (googleEnabled()) list.push({ id: 'google', label: 'Sign in with Google' });
  if (microsoftEnabled()) list.push({ id: 'microsoft', label: 'Sign in with Microsoft' });
  return list;
}

function createState(provider) {
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, { provider, exp: Date.now() + 10 * 60 * 1000 });
  // prune
  for (const [k, v] of states) {
    if (v.exp < Date.now()) states.delete(k);
  }
  return state;
}

function consumeState(state) {
  const row = states.get(state);
  states.delete(state);
  if (!row || row.exp < Date.now()) return null;
  return row.provider;
}

function authUrl(provider) {
  const state = createState(provider);
  const redirect = encodeURIComponent(callbackUrl());

  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: callbackUrl(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'online',
      prompt: 'select_account'
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }

  if (provider === 'microsoft') {
    const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
    const params = new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID,
      redirect_uri: callbackUrl(),
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid email profile User.Read',
      state
    });
    return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${params}`;
  }

  return null;
}

async function exchangeCode(provider, code) {
  if (provider === 'google') {
    const body = new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(),
      grant_type: 'authorization_code'
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body
    });
    if (!res.ok) throw new Error('Google token exchange failed');
    const tokens = await res.json();
    const ures = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + tokens.access_token }
    });
    if (!ures.ok) throw new Error('Google userinfo failed');
    const profile = await ures.json();
    return {
      provider: 'google',
      sub: String(profile.sub),
      email: String(profile.email || '').toLowerCase(),
      name: profile.name || profile.email || 'Staff',
      emailVerified: !!profile.email_verified
    };
  }

  if (provider === 'microsoft') {
    const tenant = process.env.MICROSOFT_TENANT_ID || 'common';
    const body = new URLSearchParams({
      code,
      client_id: process.env.MICROSOFT_CLIENT_ID,
      client_secret: process.env.MICROSOFT_CLIENT_SECRET,
      redirect_uri: callbackUrl(),
      grant_type: 'authorization_code'
    });
    const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body
    });
    if (!res.ok) throw new Error('Microsoft token exchange failed');
    const tokens = await res.json();
    const ures = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: 'Bearer ' + tokens.access_token }
    });
    if (!ures.ok) throw new Error('Microsoft profile failed');
    const profile = await ures.json();
    const email = String(
      profile.mail || profile.userPrincipalName || ''
    ).toLowerCase();
    return {
      provider: 'microsoft',
      sub: String(profile.id),
      email,
      name: profile.displayName || email || 'Staff',
      emailVerified: true
    };
  }

  throw new Error('Unknown provider');
}

function domainAllowed(email) {
  const domains = allowedDomains();
  if (!domains.length) return true; // if not set, any verified work email from IdP is ok (still must complete OAuth)
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return false;
  return domains.includes(parts[1].toLowerCase());
}

function findOrCreateUser(profile) {
  if (!profile.email) throw new Error('SSO account has no email');
  if (!profile.emailVerified && profile.provider === 'google') {
    throw new Error('Email is not verified with Google');
  }
  if (!domainAllowed(profile.email)) {
    throw new Error('Your email domain is not allowed for staff login');
  }

  // Prefer match by email
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(profile.email);

  // Match by sso subject
  if (!user) {
    user = db.prepare('SELECT * FROM users WHERE sso_provider = ? AND sso_sub = ?').get(
      profile.provider,
      profile.sub
    );
  }

  // Match username = local part of email
  if (!user) {
    const local = profile.email.split('@')[0];
    user = db.prepare('SELECT * FROM users WHERE username = ?').get(local);
  }

  if (user) {
    db.prepare(
      `UPDATE users SET email = COALESCE(email, ?), sso_provider = ?, sso_sub = ?, name = COALESCE(NULLIF(name,''), ?), online = 1 WHERE id = ?`
    ).run(profile.email, profile.provider, profile.sub, profile.name, user.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }

  // Auto-provision if enabled (default on when SSO is configured)
  const auto = process.env.SSO_AUTO_PROVISION !== '0';
  if (!auto) throw new Error('No staff account linked to this email. Ask an admin to add you.');

  const isAdmin =
    adminEmails().includes(profile.email) ||
    (db.prepare('SELECT COUNT(*) as c FROM users WHERE role = ?').get('admin').c === 0);

  const usernameBase = profile.email.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40) || 'staff';
  let username = usernameBase;
  let n = 1;
  while (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
    username = usernameBase + n;
    n += 1;
  }

  // Unusable password for SSO-only accounts
  const hash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);
  const result = db.prepare(
    `INSERT INTO users (username, password_hash, name, role, email, sso_provider, sso_sub, online)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    username,
    hash,
    profile.name,
    isAdmin ? 'admin' : 'agent',
    profile.email,
    profile.provider,
    profile.sub
  );

  return db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
}

async function completeLogin(provider, code) {
  const profile = await exchangeCode(provider, code);
  const user = findOrCreateUser(profile);
  const token = generateToken(user);
  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      email: user.email || null
    }
  };
}

module.exports = {
  enabled,
  providers,
  authUrl,
  consumeState,
  completeLogin,
  domainAllowed,
  publicUrl,
  callbackUrl
};
