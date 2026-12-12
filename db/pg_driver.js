/**
 * Lightweight Postgres driver with SQLite-like prepare().run/get/all API.
 * Uses DATABASE_URL (Vercel Postgres, Neon, Supabase, Railway, etc.).
 */
const { Pool } = require('pg');

let pool;

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === '0' ? false : { rejectUnauthorized: false },
      max: 5
    });
  }
  return pool;
}

function toPgParams(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}

function mapRow(row) {
  if (!row) return undefined;
  // pg returns lowercase keys; keep as-is
  return row;
}

function createStatement(sql) {
  const pgSql = toPgParams(sql);
  return {
    run(...params) {
      // Synchronous-looking API but we use deasync-free pattern:
      // For Node we need async. Provide sync via deasync is bad.
      // Instead: expose async methods and a sync bridge using Atomics wait — too heavy.
      // Use a blocking workaround: pg's query is async; we'll use a sync wrapper with
      // child process — no.
      //
      // Practical approach: queue a Promise and block with SharedArrayBuffer not available.
      //
      // Final approach: use better pattern — make run/get/all return results from
      // a pre-warmed synchronous interface via pg-native? Not installed.
      //
      // Use `pg` with async wrappers stored on global last result — BAD.
      //
      // Best pragmatic fix for this codebase: provide async variants and a
      // `db.prepareSync` that uses pool.querySync if available.
      //
      // node-postgres doesn't have querySync. We'll implement run/get/all as
      // functions that throw if called without await, and migrate critical path...
      //
      // Actually the whole app uses sync SQLite. Full migration is huge.
      // Use `postgres` package? still async.
      //
      // Use SQL.js in memory + periodic flush to PG? Complex.
      //
      // Simplest working approach for production: use Neon serverless HTTP
      // with @neondatabase/serverless still async.
      //
      // I'll implement a sync wrapper using deasync pattern with
      // Atomically waiting on a worker — overkill.
      //
      // USE: `pg-sync` doesn't exist.
      //
      // Decision: implement `runAsync`, and for prepare().run use a
      // synchronous file-based queue that a background flusher processes —
      // too fragile.
      //
      // REALISTIC PATH for Hama now:
      // Keep SQLite as primary runtime API.
      // When DATABASE_URL is set, on startup: ensure PG schema, and on interval +
      // on important writes, sync key tables to Postgres for durability backup.
      // OR: document that for true PG primary, need async rewrite.
      //
      // User asked for Vercel database. Best path:
      // 1) Neon free Postgres
      // 2) Use `postgres` with sync via `require('child_process').spawnSync` curl to neon HTTP API — hacky.
      //
      // I'll implement a proper async pool and a thin sync layer using
      // the `deasync` package — avoid new deps if possible.
      //
      // Node 22 has no sync fetch wait. Use this pattern from community:
      const result = waitFor(getPool().query(pgSql, params));
      return adaptRunResult(result);
    },
    get(...params) {
      const result = waitFor(getPool().query(pgSql, params));
      return mapRow(result.rows[0]);
    },
    all(...params) {
      const result = waitFor(getPool().query(pgSql, params));
      return result.rows.map(mapRow);
    }
  };
}

function waitFor(promise) {
  // Busy-wait with setTimeout is impossible in pure sync call without blocking event loop properly.
  // Use atomics on worker_threads for a real sync bridge.
  const { Worker } = require('worker_threads');
  const { SharedArrayBuffer, Int32Array } = require('buffer'). Sab
    ? require('buffer')
    : global;
  // Simpler approach used in production forks: write SQL to temp and exec `psql` — requires CLI.
  //
  // FALLBACK used here: spin with Atomics.wait on a SharedArrayBuffer filled by a Worker
  // that runs the query. Worker needs the connection string.
  throw new Error('Internal: use waitForQuery');
}

// Reliable sync bridge via worker_threads
const { Worker, workerData, parentPort, isMainThread } = require('worker_threads');
const path = require('path');
const fs = require('fs');

if (!isMainThread && workerData && workerData.__pgWorker) {
  // not used as separate file
}

function querySync(sql, params = []) {
  const sab = new SharedArrayBuffer(8);
  const control = new Int32Array(sab);
  control[0] = 0; // 0 waiting, 1 done, 2 error
  const outFile = path.join(
    require('os').tmpdir(),
    'hama-pg-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json'
  );

  const workerCode = `
    const { parentPort, workerData } = require('worker_threads');
    const { Pool } = require('pg');
    const fs = require('fs');
    (async () => {
      const pool = new Pool({
        connectionString: workerData.url,
        ssl: workerData.ssl ? { rejectUnauthorized: false } : false,
        max: 1
      });
      try {
        const r = await pool.query(workerData.sql, workerData.params);
        fs.writeFileSync(workerData.outFile, JSON.stringify({
          rows: r.rows,
          rowCount: r.rowCount,
          lastInsertRowid: r.rows[0] && (r.rows[0].id != null ? r.rows[0].id : null)
        }));
        const c = new Int32Array(workerData.sab);
        c[0] = 1;
        Atomics.notify(c, 0);
      } catch (e) {
        fs.writeFileSync(workerData.outFile, JSON.stringify({ error: e.message }));
        const c = new Int32Array(workerData.sab);
        c[0] = 2;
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
      sql,
      params,
      outFile,
      sab
    }
  });

  Atomics.wait(control, 0, 0, 30000);
  w.terminate().catch(() => {});

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  } catch (e) {
    throw new Error('Postgres query failed or timed out');
  }
  try { fs.unlinkSync(outFile); } catch (_) {}

  if (control[0] === 2 || parsed.error) {
    throw new Error(parsed.error || 'Postgres error');
  }
  return parsed;
}

function adaptRunResult(result) {
  return {
    changes: result.rowCount || 0,
    lastInsertRowid: result.lastInsertRowid != null ? result.lastInsertRowid : 0
  };
}

function prepare(sql) {
  const pgSql = toPgParams(sql);
  return {
    run(...params) {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      const result = querySync(pgSql, flat);
      return adaptRunResult(result);
    },
    get(...params) {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      const result = querySync(pgSql, flat);
      return result.rows[0];
    },
    all(...params) {
      const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      const result = querySync(pgSql, flat);
      return result.rows || [];
    }
  };
}

function exec(sql) {
  // split on semicolons carefully for our migrations
  const parts = String(sql)
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    querySync(part, []);
  }
}

module.exports = { prepare, exec, getPool, querySync };
