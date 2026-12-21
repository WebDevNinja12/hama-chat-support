/**
 * Central SSO is implemented in routes/auth.js (GET /api/auth/central-sso).
 * This module remains for backward imports but re-exports the same router path
 * behavior via a thin note — prefer mounting only auth routes.
 */
const express = require('express');
const router = express.Router();

router.get('/central-sso', (req, res) => {
  const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(307, '/api/auth/central-sso' + q);
});

module.exports = router;
