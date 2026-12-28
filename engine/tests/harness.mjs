// In-process engine for tests: dist/_worker.js + a node:sqlite D1 adapter (the same subset as node_engine.mjs), no HTTP server.
//   const E = await makeEngine({ db: '/tmp/x.sqlite' });   await E.get('/api/tick?force=1');   E.sql.prepare(...)
// Every D1 statement is recorded in E.statements so a test can prove what the engine touched.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
let workerMemo = null;
async function loadWorker() {
  if (workerMemo) return workerMemo;
  const dir = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'whisk-h-'));
  const file = path.join(dir, 'worker.mjs');
  writeFileSync(file, readFileSync(path.join(here, '..', 'dist', '_worker.js'), 'utf8'));
  workerMemo = (await import(pathToFileURL(file).href)).default;
  rmSync(dir, { recursive: true, force: true });
  return workerMemo;
}

export async function makeEngine({ env = {}, db = ':memory:' } = {}) {
  const sqlite = new DatabaseSync(db);
  const schema = readFileSync(path.join(here, '..', 'schema.sql'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  for (const st of schema.split(';').map((s) => s.trim()).filter(Boolean)) sqlite.exec(st);
  const statements = [];
  const norm = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'bigint' ? Number(v) : v);
  class Stmt {
    constructor(sql, params = []) { this.statement = sql; this.params = params; }
    bind(...p) { return new Stmt(this.statement, p.map(norm)); }
    _exec(kind) {
      statements.push(this.statement);
      const s = sqlite.prepare(this.statement);
      const isRead = /^\s*(SELECT|WITH)/i.test(this.statement) || /RETURNING/i.test(this.statement);
      if (kind === 'first') { const r = s.get(...this.params); return r ? { ...r } : null; }
      if (isRead) { const rows = s.all(...this.params).map((r) => ({ ...r })); return { results: rows, success: true, meta: { rows_read: rows.length, rows_written: /^\s*SELECT/i.test(this.statement) ? 0 : rows.length, changes: rows.length } }; }
      const r = s.run(...this.params);
      return { results: [], success: true, meta: { changes: Number(r.changes), rows_written: Number(r.changes), rows_read: 0 } };
    }
    async all() { return this._exec('all'); }
    async first() { return this._exec('first'); }
    async run() { return this._exec('run'); }
  }
  const DB = {
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) { sqlite.exec('BEGIN'); try { const out = stmts.map((s) => s._exec('all')); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } },
  };
  if (!globalThis.caches) globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const worker = await loadWorker();
  const fullEnv = { DEV: '1', DB, SESSION_SECRET: randomBytes(36).toString('base64url'), CONFIG_URL: 'http://127.0.0.1:9/config.js', SITE_DOMAIN: 'whiskhood.xyz', ...env };
  async function req(method, p, body, token, headers = {}) {
    const h = { 'content-type': 'application/json', ...headers };
    if (token) h.authorization = 'Bearer ' + token;
    const pending = [];
    const r = await worker.fetch(new Request('http://127.0.0.1' + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), fullEnv, { waitUntil: (x) => pending.push(x), passThroughOnException() {} });
    const text = await r.text();
    await Promise.allSettled(pending);
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { status: r.status, json, text };
  }
  return {
    env: fullEnv, sql: sqlite, statements,
    get: (p, token) => req('GET', p, undefined, token),
    post: (p, body, token) => req('POST', p, body, token),
    // keep the desk tick from running (its lock is set far ahead)
    holdDesk() { sqlite.prepare("UPDATE meta SET v = '99999999999' WHERE k = 'lock'").run(); },
    meta(k) { const r = sqlite.prepare('SELECT v FROM meta WHERE k = ?').get(k); return r ? JSON.parse(r.v) : null; },
  };
}

