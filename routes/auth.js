const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { generateToken, authRequired } = require('../middleware/auth');
const sso = require('../utils/sso');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many login attempts, please try again later' }
});

/** Public: which SSO buttons to show */
router.get('/sso/providers', (req, res) => {
  res.json({
    enabled: sso.enabled(),
    providers: sso.providers(),
    passwordLogin: process.env.SSO_PASSWORD_LOGIN !== '0'
  });
});

/** Start OAuth — redirects to Google or Microsoft */
router.get('/sso/:provider', loginLimiter, (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!['google', 'microsoft'].includes(provider)) {
    return res.status(400).send('Unknown SSO provider');
  }
  const url = sso.authUrl(provider);
  if (!url) {
    return res.status(503).send('This SSO provider is not configured. Set client id and secret in environment variables.');
  }
  res.redirect(url);
});

/** OAuth callback from IdP */
router.get('/sso/callback', loginLimiter, async (req, res) => {
  try {
    const { code, state, error, error_description } = req.query || {};
    if (error) {
      const msg = encodeURIComponent(String(error_description || error));
      return res.redirect('/dashboard?sso_error=' + msg);
    }
    if (!code || !state) {
      return res.redirect('/dashboard?sso_error=' + encodeURIComponent('Missing code from identity provider'));
    }
    const provider = sso.consumeState(String(state));
    if (!provider) {
      return res.redirect('/dashboard?sso_error=' + encodeURIComponent('Login session expired. Try again.'));
    }
    const result = await sso.completeLogin(provider, String(code));
    // Hand token to dashboard via one-time fragment-friendly query (token in URL is short-lived use)
    const q = new URLSearchParams({
      sso_token: result.token,
      sso_user: JSON.stringify(result.user)
    });
    return res.redirect('/dashboard?' + q.toString());
  } catch (err) {
    console.error('SSO callback error', err.message);
    return res.redirect(
      '/dashboard?sso_error=' + encodeURIComponent(err.message || 'SSO login failed')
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

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  db.prepare('UPDATE users SET online = 1 WHERE id = ?').run(user.id);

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
