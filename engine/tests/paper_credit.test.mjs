// Paper credit (src/lib/credit.js + the desk): tiers, backing, the daily 00:00 UTC recompute, line-sized fills and the endpoints.
// Part 1 is the pure lib. Part 2 runs the real engine in process (tests/harness.mjs, node:sqlite) on the fixture candles served by a
// stubbed Lighter, catches up 7 days (24 replay hours, then live), with two Studio cats (owner on Holder; owner with a 3-day-old Pro
// read that the engine reads again: Free, no CA yet), then checks every fill, the line changes, the endpoints and runs
// tests/determinism.mjs on the database (one-pass recompute of every fill and every 00:00 line). Offline: no Lighter, no chain.
// run: node tests/paper_credit.test.mjs
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import * as L from '../src/lib/cat.js';
import { makeEngine } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, failN = 0;
const ok = (c, m, extra) => { if (c) { pass++; if (process.env.V) console.log('  ok  ', m); } else { failN++; console.log('FAIL', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const H = 3600, D = 86400;

// ---------------- 1. the lib ----------------
{
  const T = (s) => { const t = L.creditTier(s); return [t.tier, t.base]; };
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok(eq(T(0), [1, 10000]) && eq(T(299), [1, 10000]) && eq(T(300), [2, 25000]) && eq(T(499), [2, 25000]) && eq(T(500), [3, 50000]) && eq(T(699), [3, 50000])
    && eq(T(700), [4, 100000]) && eq(T(849), [4, 100000]) && eq(T(850), [5, 250000]) && eq(T(1000), [5, 250000]), 'tier boundaries 300 / 500 / 700 / 850');
  ok(eq(T(-5), [1, 10000]) && eq(T(4000), [5, 250000]) && eq(T(NaN), [1, 10000]) && eq(T('612'), [3, 50000]) && eq(T(299.9), [1, 10000]), 'odd scores are clamped and floored');
  ok(L.creditTier(0).base === L.START_EQUITY && L.CREDIT.start === 10000, 'the bottom tier is the $10,000 paper book');
  const names = L.CREDIT.tiers.map((t) => t.name).join();
  ok(names === 'Kitten,Tomcat,Prowler,Panther,Lion', 'tier names: ' + names);
  const cl = (s, k, p) => L.creditLine(s, k, p);
  ok(cl(320, 'studio', 'free').line === 25000 && cl(320, 'studio', 'holder').line === 37500 && cl(900, 'studio', 'pro').line === 500000 && cl(100, 'studio', 'pro').line === 20000, 'Studio backing: Free ×1, Holder ×1.5, Pro ×2');
  ok(cl(900, 'house', 'pro').line === 250000 && cl(900, 'house', 'pro').plan === null && cl(900, 'ai', 'holder').backing === 1, 'house cats and Nyx: ×1 whatever is passed');
  ok(cl(320, 'studio', 'whale').backing === 1 && cl(320, 'studio', 'whale').plan === 'free' && cl(320, 'studio', null).plan === 'free', 'an unknown or missing plan counts as Free');
  const s0 = L.creditStart(1000 * H);
  ok(s0.line === 10000 && s0.backing === 1 && s0.since === 1000 * H && s0.changes.length === 1 && s0.changes[0].why === 'start', 'every cat starts at $10,000 ×1');
  const at = 20 * D;
  const up = L.creditRecompute(s0, cl(344, 'house'), at);
  ok(up.line === 25000 && up.checkedAt === at && up.changes.length === 2 && up.changes[1].why === 'up' && up.changes[1].score === 344 && up.changes[1].at === at, 'a higher score moves the line up and logs it');
  const same = L.creditRecompute(up, cl(410, 'house'), at + D);
  ok(same.line === 25000 && same.changes.length === 2 && same.score === 410 && same.checkedAt === at + D, 'same tier: no new change, score and checkedAt updated');
  const down = L.creditRecompute(same, cl(120, 'house'), at + 2 * D);
  ok(down.line === 10000 && down.changes.length === 3 && down.changes[2].why === 'down', 'a lower score moves the line down');
  const swap = L.creditRecompute(L.creditRecompute(s0, cl(320, 'studio', 'pro'), at), cl(510, 'studio', 'free'), at + D);
  ok(swap.line === 50000 && swap.changes.length === 3 && swap.changes[2].why === 'same line' && swap.changes[2].tier === 3, '$25,000 ×2 → $50,000 ×1: same line, tier change still logged');
  let many = s0; for (let i = 0; i < 30; i++) many = L.creditRecompute(many, cl(i % 2 ? 320 : 100, 'house'), at + i * D);
  ok(many.changes.length === 10 && many.changes[9].at === at + 29 * D, 'only the last 10 changes are kept');
  ok(L.isRecomputeHour(at - H) && !L.isRecomputeHour(at) && !L.isRecomputeHour(at + 22 * H), 'the recompute follows the candle that closes at 00:00 UTC');
  ok(L.nextRecompute(at) === at + D && L.nextRecompute(at + 1) === at + D && L.nextRecompute(at - 1) === at, 'nextRecompute = the next 00:00 UTC after t');
  ok(L.atLine(774.74, 25000) === 1936.85 && L.atLine(null, 25000) === null && L.atLine(-1.35, 37500) === -5.06 && L.atLine(774.74, null) === 774.74 && L.atLine(0.12345678, 25000, 8) === 0.30864195, 'line-sized amounts: value × line / 10,000');
  // the same record always gives the same line: a fixture backtest's stats → score → tier, twice
  const fx = JSON.parse(readFileSync(new URL('./fixtures/candles.json', import.meta.url)));
  const rule = { ...L.PLAYBOOK_BY_ID.breakout20.rule, markets: Object.keys(fx.markets) };
  const lineOf = () => { const bt = L.backtest(rule, L.makeData(fx.markets), { from: fx.end - 300 * H, to: fx.end }); return L.creditLine(L.scoreOf({ kind: 'house', live: bt.stats, liveFills: bt.fills.length, chainOk: true, liveSince: fx.end - 300 * H, asOf: fx.end }).score, 'house'); };
  const l1 = lineOf(), l2 = lineOf();
  ok(eq(l1, l2) && l1.line >= 10000, `a fixture record gives the same line twice: score ${l1.score} → $${l1.line}`);
}

// ---------------- 2. the desk, in process, on fixture candles ----------------
const fx = JSON.parse(readFileSync(new URL('./fixtures/candles.json', import.meta.url)));
const SYMS = Object.keys(fx.markets);
const now0 = Math.floor(Date.now() / 1000), lastClosed = Math.floor((now0 - 90) / H) * H - H, shift = lastClosed - fx.end;
const CANDLES = Object.fromEntries(SYMS.map((s) => [s, fx.markets[s].map((c) => ({ ...c, t: c.t + shift }))]));
const fetched = [];
const realFetch = globalThis.fetch;
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  fetched.push(url);
  if (url.startsWith('https://api.rh.lighter.xyz/api/v1/orderBooks')) return json({ order_books: SYMS.map((s) => ({ market_id: L.MARKET_BY_SYM[s].id, symbol: s, market_type: 'perp', status: 'active' })) });
  if (url.startsWith('https://api.rh.lighter.xyz/api/v1/candles')) {
    const q = new URL(url).searchParams, mid = Number(q.get('market_id')), s = Number(q.get('start_timestamp')), e = Number(q.get('end_timestamp')), n = Number(q.get('count_back'));
    const sym = SYMS.find((x) => L.MARKET_BY_SYM[x].id === mid);
    const list = sym ? CANDLES[sym].filter((c) => c.t >= s && c.t <= e).slice(-n) : [];
    return json({ c: list.map((c) => ({ t: c.t * 1000, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v })) });
  }
  if (url.startsWith('http://127.0.0.1:9/')) return new Response('not here', { status: 404 });
  throw new Error('unexpected fetch in the paper credit test: ' + url);
};

const dir = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'whisk-pc-'));
const dbFile = path.join(dir, 'desk.sqlite');
try {
  const E = await makeEngine({ db: dbFile });
  const t1 = await E.get('/api/tick?force=1');
  ok(t1.status === 200 && t1.json.ran && t1.json.hours > 0 && t1.json.credit === undefined, 'first tick seeds the desk (no on-chain credit field any more)', t1.json);
  // from the next hour on the house cats are live; two Studio cats join at the same hour
  const S1 = E.meta('state'), start = S1.last + H;
  E.sql.prepare('UPDATE agents SET live_since = ? WHERE house = 1').run(start);
  const plan = (tier, readAt) => JSON.stringify({ holderMin: 1e6, proMin: 5e6, ca: '', readAt, refreshAfter: readAt + 600, tier, balance: tier === 'free' ? 0 : 2e6, live: true, perWallet: [] });
  E.sql.prepare('INSERT INTO accounts (id, created, sv, plan) VALUES (?, ?, 0, ?)').run('acctholder', now0, plan('holder', now0));
  E.sql.prepare('INSERT INTO accounts (id, created, sv, plan) VALUES (?, ?, 0, ?)').run('acctold', now0, plan('pro', now0 - 3 * D));
  const rule = L.validateRule({ ...L.playbookRule('momentum72'), markets: SYMS }).rule;
  for (const [id, acct] of [['upc1', 'acctholder'], ['upc2', 'acctold']]) {
    const st = { book: L.newBook(), seq: 0, head: L.GENESIS, lastH: start - H, all: L.newAcc(L.START_EQUITY, start), live: L.newAcc(L.START_EQUITY, start), curve: [], liveN: 0, credit: L.creditStart(start) };
    E.sql.prepare('INSERT INTO agents (id, name, house, owner, owner_addr, playbook, rule, status, created, live_since, start_h, st, card, updated) VALUES (?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, 'Studio ' + id, acct, '0x' + id.padStart(40, '0'), JSON.stringify(rule), 'running', start - H, start - H, start, JSON.stringify(st), '{}', now0);
  }
  let ticks = 1, hours = t1.json.hours, oldAt = null;
  for (; ticks < 25; ticks++) {
    const t = await E.get('/api/tick?force=1');
    if (!t.json || !t.json.ran) break;
    hours += t.json.hours;
    if (ticks === 3) {
      // tabby as a database written before paper credit: no credit state, no live-fill count, no line on its fills so far
      const tb = E.sql.prepare("SELECT st FROM agents WHERE id = 'tabby'").get(), st = JSON.parse(tb.st);
      delete st.credit; delete st.liveN; delete st.posLine; oldAt = st.lastH + H;
      E.sql.prepare("UPDATE agents SET st = ? WHERE id = 'tabby'").run(JSON.stringify(st));
      E.sql.prepare("UPDATE trades SET line = NULL WHERE agent = 'tabby'").run();
    }
    if (t.json.hours === 0 && E.meta('state').last >= lastClosed) break;
  }
  const S = E.meta('state');
  ok(S.last === lastClosed, `caught up to the last closed hour in ${ticks} ticks (${hours} desk hours)`, { last: S.last, lastClosed });

  const agents = E.sql.prepare('SELECT id, house, owner, rule, st, card FROM agents').all().map((a) => ({ ...a, st: JSON.parse(a.st), card: JSON.parse(a.card || '{}'), rule: JSON.parse(a.rule) }));
  const rows = E.sql.prepare('SELECT agent, seq, mode, sym, side, h, value, pnl, qty, line FROM trades ORDER BY agent, seq').all();
  const tabbyOld = rows.filter((r) => r.agent === 'tabby' && r.line == null);
  ok(rows.length > 50 && rows.every((r) => r.line != null || (r.agent === 'tabby' && r.h < oldAt)), `every fill carries its line (${rows.length} fills; ${tabbyOld.length} older tabby rows left NULL)`);
  const tb = agents.find((a) => a.id === 'tabby').st;
  ok(oldAt && tb.credit.since === oldAt && tb.credit.changes.length >= 1 && tb.liveN === rows.filter((r) => r.agent === 'tabby' && r.mode === 'live').length,
    'a pre-credit state starts its line at the next hour ($10,000) and counts its live fills from the ledger', { since: tb.credit.since, oldAt, liveN: tb.liveN });
  ok(rows.filter((r) => r.mode === 'replay' && r.line != null).every((r) => r.line === 10000), 'replay fills: $10,000 (before going live every cat is under 300)');
  const midnights = []; for (let h = start; h <= S.last; h += H) if (L.isRecomputeHour(h)) midnights.push(h + H);
  ok(midnights.length >= 5, `${midnights.length} 00:00 UTC recomputes in the live stretch`);
  let raised = 0;
  for (const a of agents) {
    const c = a.st.credit, kind = a.rule.ai ? 'ai' : a.house ? 'house' : 'studio';
    ok(c && c.line === c.base * c.backing && L.CREDIT.tiers.some((t) => t.line === c.base), `${a.id}: line ${c && c.line} = base ${c && c.base} × ${c && c.backing}`);
    const live = rows.filter((r) => r.agent === a.id && r.mode === 'live').length;
    ok(a.st.liveN === live, `${a.id}: live-fill count ${a.st.liveN} = ${live} rows`);
    if (kind !== 'ai') ok(c.checkedAt === midnights[midnights.length - 1], `${a.id}: last recompute at the last 00:00 the desk passed`, { checkedAt: c.checkedAt, last: midnights[midnights.length - 1] });
    ok(c.changes.every((x) => x.why === 'start' || (x.at % D === 0 && x.line === x.base * x.backing)), `${a.id}: every change sits on a 00:00 UTC and line = base × backing`);
    if (kind !== 'studio') ok(c.backing === 1 && c.plan === null, `${a.id}: no owner, ×1`);
    if (c.changes.some((x) => x.line > 10000)) raised++;
    // the fills: a buy at the line in force at that hour, a sell at its buy's line
    const inForce = (h) => { let l = 10000; for (const x of c.changes) if (x.at <= h) l = x.line; return l; };
    const open = {}; let wrong = 0;
    for (const r of rows.filter((x) => x.agent === a.id)) {
      if (r.side === 'buy') { if (r.mode === 'live' && r.line !== inForce(r.h)) wrong++; open[r.sym] = r.line; }
      else { if (r.line !== (open[r.sym] != null ? open[r.sym] : 10000)) wrong++; delete open[r.sym]; }
    }
    ok(wrong === 0 || c.changes[0].why !== 'start', `${a.id}: every fill sized at the line in force (buy) or its buy's line (sell)`, { wrong });
  }
  ok(raised >= 1, `${raised} cat(s) earned a line above $10,000 from their live record`);
  const u1 = agents.find((a) => a.id === 'upc1').st.credit, u2 = agents.find((a) => a.id === 'upc2').st.credit;
  ok(u1.backing === 1.5 && u1.plan === 'holder' && u1.changes.filter((x) => x.why !== 'start').every((x) => x.backing === 1.5), `Studio cat of a Holder: ×1.5 (line $${u1.line})`);
  ok(u2.backing === 1 && u2.plan === 'free', 'Studio cat whose Pro read was 3 days old: read again (no CA yet → Free), ×1');
  ok(!fetched.some((u) => /publicnode|drpc|rpc\.|chain\.robinhood/i.test(u)), 'nothing was fetched from a chain RPC (no CA: the plan read is local)', fetched.filter((u) => !u.includes('lighter')));

  // ---- endpoints
  const desk = await E.get('/api/desk');
  const row = desk.json.agents.find((x) => x.id === 'upc1');
  ok(row && row.credit && row.credit.line === u1.line && row.credit.backing.multiplier === 1.5 && row.credit.backing.plan === 'holder' && row.credit.tier === u1.tier && row.credit.name === u1.name
    && row.credit.nextRecompute === L.nextRecompute(S.last + H) && Array.isArray(row.credit.changes) && row.credit.changes[0].at >= row.credit.changes[row.credit.changes.length - 1].at, 'GET /api/desk rows: line, tier, backing, next recompute, changes (newest first)', row && row.credit);
  ok(desk.json.agents.every((x) => x.credit && x.credit.unit === 'USD, paper money' && x.credit.changes.length <= 10), 'every desk row has its credit block');
  const sc = await E.get('/api/score/bengal'), b = agents.find((a) => a.id === 'bengal');
  ok(sc.status === 200 && sc.json.parts.map((p) => p.name).join() === 'exam,record,fills,days,risk' && sc.json.credit.line === b.st.credit.line && sc.json.credit.atScoreNow && sc.json.credit.atScoreNow.line === L.creditLine(sc.json.score, 'house').line,
    'GET /api/score/:id: risk part + credit block (+ atScoreNow)', sc.json.credit);
  const v1 = await E.get('/api/v1/score/upc1');
  ok(v1.status === 200 && v1.json.credit.line === u1.line && v1.json.credit.backing.multiplier === 1.5, 'GET /api/v1/score/:id carries the credit block');
  const mcp = await E.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'score', arguments: { id: 'upc1' } } });
  const mtext = mcp.json && mcp.json.result && mcp.json.result.content && mcp.json.result.content[0] && mcp.json.result.content[0].text;
  ok(mtext && JSON.parse(mtext).credit.line === u1.line, 'MCP tool score carries the credit block');
  const ag = await E.get('/api/agents/bengal'), agU = await E.get('/api/agents/upc1');
  const tr = (ag.json.trades || []).concat(agU.json.trades || []);
  ok(tr.length > 10 && tr.every((t) => t.line > 0 && t.lineValue === Math.round(t.value * t.line / 10000 * 100) / 100 && (t.pnl == null ? t.linePnl === null : t.linePnl === Math.round(t.pnl * t.line / 10000 * 100) / 100)), `trade rows: lineValue / linePnl = value / pnl × line / 10,000 (${tr.length} rows)`);
  ok(tr.some((t) => t.line > 10000 && t.lineValue > t.value), 'fills after a raise are bigger in dollars than the $10,000 book\'s');
  ok(agU.json.agent.credit && agU.json.agent.credit.line === u1.line && (agU.json.agent.open || []).every((p) => p.lineValue === L.atLine(p.value, p.line)), 'GET /api/agents/:id: agent.credit and line-sized open positions');
  const gone = await Promise.all(['/api/credit', '/api/v1/credit'].map((p) => E.get(p)));
  const inv = await E.post('/api/invite', { agent: 'upc1', agentId: '1' });
  ok(gone[0].status === 404 && gone[1].status === 404 && inv.status === 404, 'GET /api/credit, /api/v1/credit and POST /api/invite are gone (404)');
  // a tick with nothing to do changes nothing
  const before = JSON.stringify(E.sql.prepare('SELECT st FROM agents ORDER BY id').all());
  await E.get('/api/tick?force=1');
  ok(JSON.stringify(E.sql.prepare('SELECT st FROM agents ORDER BY id').all()) === before || E.meta('state').last > S.last, 'an idle tick leaves every line as it was');

  // ---- the whole ledger and every 00:00 line, recomputed in one pass
  const det = spawnSync(process.execPath, [path.join(here, 'determinism.mjs'), dbFile], { encoding: 'utf8' });
  const lastLines = (det.stdout || '').trim().split('\n').slice(-2).join(' | ');
  ok(det.status === 0 && /paper credit: (\d+)\/\1 fills sized/.test(det.stdout) && !/0 daily recomputes/.test(det.stdout), 'determinism.mjs: fills identical and every line reproduced: ' + lastLines, det.stderr && det.stderr.slice(-400));
} finally {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
