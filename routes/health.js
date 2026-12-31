const express = require('express');
const db = require('../db');

const router = express.Router();

/**
 * GET /api/health
 * GET /api/health?db=1 — SELECT 1 (503 if DB fails)
 */
router.get('/health', (req, res) => {
  const deep = req.query.db === '1';
  const body = {
    status: 'ok',
    service: 'hama-chat-support',
    company: 'Hama Enterprise Ng',
    time: new Date().toISOString(),
    db: 'skipped',
  };
  if (!deep) return res.json(body);
  try {
    const t0 = Date.now();
    db.prepare('SELECT 1 AS ok').get();
    body.db = 'ok';
    body.dbMs = Date.now() - t0;
    return res.json(body);
  } catch (e) {
    console.error('[health] db', e.message);
    body.status = 'degraded';
    body.db = 'error';
    return res.status(503).json(body);
  }
});

module.exports = router;
