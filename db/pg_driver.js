/**
 * Postgres driver (DATABASE_URL) with SQLite-like prepare().run/get/all.
 * Works with Neon, Vercel Postgres, Supabase, Railway, Render.
 */
const { Worker } = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');

function rewriteSql(sql) {
  let s = String(sql);

  // SQLite → Postgres auto-increment primary keys
  s = s.replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'SERIAL PRIMARY KEY');
  s = s.replace(/\bAUTOINCREMENT\b/gi, '');

  // SQLite datetime helpers
  s = s.replace(/datetime\('now'\)/gi, 'NOW()');
  s = s.replace(/datetime\("now"\)/gi, 'NOW()');
  s = s.replace(/datetime\('now',\s*'\-(\d+)\s+days'\)/gi, "(NOW() - INTERVAL '$1 days')");
  s = s.replace(/date\('now'\)/gi, 'CURRENT_DATE');

  // Common upsert patterns
  s = s.replace(
    /INSERT OR REPLACE INTO settings\s*\(key,\s*value\)\s*VALUES\s*\(\?,\s*\?\)/gi,
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value'
  );
  s = s.replace(/INSERT OR REPLACE INTO chats/gi, 'INSERT INTO chats');
  s = s.replace(/INSERT OR IGNORE INTO/gi, 'INSERT INTO');

  return s;
}

function toPgParams(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}

function querySync(sql, params = []) {
  const sab = new SharedArrayBuffer(4);
  const control = new Int32Array(sab);
  control[0] = 0;
  const outFile = path.join(
    os.tmpdir(),
    `hama-pg-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`
  );

  const workerCode = `
    const { workerData } = require('worker_threads');
    const { Pool } = require('pg');
    const fs = require('fs');
    (async () => {
      const pool = new Pool({
        connectionString: workerData.url,
        ssl: workerData.ssl ? { rejectUnauthorized: false } : false,
        max: 1,
        connectionTimeoutMillis: 15000
      });
      try {
        let sql = workerData.sql;
        // Prefer RETURNING id for inserts without explicit id
        if (/^\s*INSERT\s+INTO/i.test(sql) && !/RETURNING/i.test(sql) && !/\bON CONFLICT\b/i.test(sql)) {
          sql = sql.replace(/;?\s*$/, '') + ' RETURNING id';
        }
        const r = await pool.query(sql, workerData.params);
        const lastId = r.rows[0] && r.rows[0].id != null ? r.rows[0].id : 0;
        fs.writeFileSync(workerData.outFile, JSON.stringify({
          rows: r.rows,
          rowCount: r.rowCount,
          lastInsertRowid: lastId
        }));
        const c = new Int32Array(workerData.sab);
        Atomics.store(c, 0, 1);
        Atomics.notify(c, 0);
      } catch (e) {
        fs.writeFileSync(workerData.outFile, JSON.stringify({ error: e.message }));
        const c = new Int32Array(workerData.sab);
        Atomics.store(c, 0, 2);
        Atomics.notify(c, 0);
      } finally {
        try { await pool.end(); } catch (_) {}
      }
    })();
  `;

  const w = new Worker(workerCode, {
    eval: true,
    workerData: {
      url: process.env.DATABASE_URL,
      ssl: process.env.PGSSL !== '0',
      sql: toPgParams(rewriteSql(sql)),
      params,
      outFile,
      sab
    }
  });

  const wait = Atomics.wait(control, 0, 0, 30000);
  w.terminate().catch(() => {});

  if (wait === 'timed-out') {
    try { fs.unlinkSync(outFile); } catch (_) {}
    throw new Error('Postgres query timed out');
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  } catch {
    throw new Error('Postgres query failed');
  }
  try { fs.unlinkSync(outFile); } catch (_) {}

  if (control[0] === 2 || parsed.error) {
    throw new Error(parsed.error || 'Postgres error');
  }
  return parsed;
}

function prepare(sql) {
  return {
    run(...params) {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      const result = querySync(sql, flat);
      return { changes: result.rowCount || 0, lastInsertRowid: result.lastInsertRowid || 0 };
    },
    get(...params) {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      const result = querySync(sql, flat);
      return result.rows[0];
    },
    all(...params) {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      const result = querySync(sql, flat);
      return result.rows || [];
    }
  };
}

function exec(sql) {
  const parts = String(sql)
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    // Skip SQLite-only PRAGMA
    if (/^PRAGMA/i.test(part)) continue;
    querySync(part, []);
  }
}

function initSchema() {
  const schemaPath = path.join(__dirname, 'schema_pg.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  exec(schema);
}

module.exports = { prepare, exec, querySync, initSchema, rewriteSql };
