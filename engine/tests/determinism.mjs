// Recomputes every agent's ledger in ONE pass from the stored candles (all history, a different array start than the ticks used)
// and compares fill by fill + hash by hash with what the chunked ticks wrote. usage: node determinism.mjs <sqlite file>
// The AI cat (rule.ai) decides from stored model calls, not from a rule, so it cannot be recomputed from candles: for it the test checks
// the hash chain and that every model-made fill cites a decision hour stored in ai_calls (reported apart, not in the identical count).
// Paper credit: the same pass recomputes the score at every 00:00 UTC (src/lib/credit.js) and checks that every stored fill was sized
// at the line in force then (tier of that score × a backing the cat's kind allows; a sell at its buy's line), and that the kept
// line changes (agents.st.credit.changes) name the same score and tier. Rows written before paper credit (line NULL) are skipped.
import { DatabaseSync } from 'node:sqlite';
import * as L from '../src/lib/cat.js';
const db = new DatabaseSync(process.argv[2]);
const H = 3600;
const bySym = {};
for (const m of L.MARKETS) {
  const rows = db.prepare('SELECT d, j FROM cdays WHERE m = ? ORDER BY d').all(m.id);
  bySym[m.sym] = rows.flatMap((r) => JSON.parse(r.j)).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] }));
}
const data = L.makeData(bySym);
const state = JSON.parse(db.prepare("SELECT v FROM meta WHERE k = 'state'").get().v);
const hasLine = db.prepare('PRAGMA table_info(trades)').all().some((c) => c.name === 'line');
let bad = 0, total = 0, lineChecked = 0, lineBad = 0, recomputes = 0, changesChecked = 0;
const decided = new Set(db.prepare('SELECT h FROM ai_calls').all().map((r) => r.h));
const ALLOWED = { studio: Object.values(L.CREDIT.backing), house: [1], ai: [1] };
for (const a of db.prepare('SELECT id, house, rule, start_h, live_since, st FROM agents').all()) {
  const rule = JSON.parse(a.rule), book = L.newBook(); let seq = 0, prev = L.GENESIS;
  const stored = db.prepare('SELECT * FROM trades WHERE agent = ? ORDER BY seq').all(a.id);
  if (rule.ai) {
    const chain = await L.verifyChain(stored.map((r) => ({ agent: r.agent, seq: r.seq, mode: r.mode, sym: r.sym, marketId: r.mid, side: r.side, kind: r.kind, hour: r.h, price: r.price, qty: r.qty, value: r.value, fee: r.fee, pnl: r.pnl, template: r.reason, prevHash: r.prev, hash: r.hash })));
    const model = stored.filter((r) => r.kind === 'ai' || (r.side === 'buy' && /The AI cat bought/.test(r.reason)));
    const orphan = model.filter((r) => { const m = /Decision #(\d{10})/.exec(r.reason); return !m || !decided.has(Number(m[1])); });
    if (!chain.ok || orphan.length) bad++;
    console.log(a.id.padEnd(8), 'fills', String(stored.length).padStart(4), 'chain', chain.ok ? 'ok' : 'BROKEN ' + chain.reason, '· AI agent:', model.length, 'model-made fills,', orphan.length, 'without a stored decision');
    continue;
  }
  // the desk's running stats, as desk.js keeps them: all hours, and live from the first live hour (a Studio cat is live from its start)
  const kind = a.house ? 'house' : 'studio', st = JSON.parse(a.st || '{}') || {}, cr = st.credit || null;
  const all = L.newAcc(L.START_EQUITY, a.start_h);
  let live = kind === 'studio' ? L.newAcc(L.START_EQUITY, a.start_h) : null, liveN = 0;
  let inForce = [L.CREDIT.start];   // lines a buy may carry now
  const posLine = {}, atScore = new Map();
  const lineErr = (msg) => { lineBad++; if (lineBad < 6) console.log('LINE', a.id, msg); };
  for (let h = a.start_h; h <= state.last; h += H) {
    const mode = h + H <= a.live_since ? 'replay' : 'live';
    if (mode === 'live' && !live) { live = L.newAcc(all.eq, h); live.hb = { ...book.last }; }
    const r = L.stepHour(book, rule, data, h, { reasons: true });
    for (const f of r.fills) {
      seq++;
      const t = { agent: a.id, seq, mode, sym: f.sym, marketId: L.MARKET_BY_SYM[f.sym].id, side: f.side, kind: f.kind, hour: f.h, price: f.price, qty: f.qty, value: f.value, fee: f.fee, pnl: f.pnl, template: f.template, prevHash: prev };
      t.hash = await L.tradeHash(t); prev = t.hash;
      const s = stored[seq - 1]; total++;
      if (!s || s.hash !== t.hash) { bad++; if (bad < 5) console.log('MISMATCH', a.id, seq, s && { h: s.h, sym: s.sym, side: s.side, price: s.price, hash: s.hash.slice(0, 12) }, { h: t.hour, sym: t.sym, side: t.side, price: t.price, hash: t.hash.slice(0, 12) }); }
      if (s && hasLine && s.line != null && cr) {
        lineChecked++;
        if (f.side === 'buy') { if (!inForce.includes(s.line)) lineErr(`#${seq} ${f.sym} buy at ${s.line}, expected one of ${inForce.join('/')}`); posLine[f.sym] = s.line; }
        else { const want = posLine[f.sym] != null ? posLine[f.sym] : L.START_EQUITY; if (s.line !== want) lineErr(`#${seq} ${f.sym} sell at ${s.line}, its buy was at ${want}`); delete posLine[f.sym]; }
      }
      L.accFill(all, f); if (mode === 'live') { L.accFill(live, f); liveN++; }
    }
    L.accHour(all, book, r.eq, r.inv, rule.markets);
    if (live) L.accHour(live, book, r.eq, r.inv, rule.markets);
    if (cr && h >= cr.since && L.isRecomputeHour(h)) {
      const sc = L.scoreOf({ kind, live: live ? L.accStats(live) : null, liveFills: liveN, chainOk: true, liveSince: a.live_since, asOf: h });
      const t = L.creditTier(sc.score);
      inForce = ALLOWED[kind].map((m) => t.base * m);
      atScore.set(h + H, { score: sc.score, base: t.base });
      recomputes++;
    }
  }
  if (seq !== stored.length) { bad++; console.log('COUNT', a.id, 'recomputed', seq, 'stored', stored.length); }
  // the kept line changes name the score and tier this pass found at the same 00:00
  for (const c of (cr && cr.changes) || []) {
    if (c.why === 'start') continue;
    const x = atScore.get(c.at);
    if (!x) continue;                                          // a change after the last stored hour cannot happen; older ones fell off
    changesChecked++;
    if (x.score !== c.score || x.base !== c.base || c.line !== c.base * c.backing || !ALLOWED[kind].includes(c.backing)) lineErr(`change at ${c.at}: stored score ${c.score} base ${c.base} ×${c.backing}, recomputed score ${x.score} base ${x.base}`);
  }
  const rows = stored.map((r) => ({ agent: r.agent, seq: r.seq, mode: r.mode, sym: r.sym, marketId: r.mid, side: r.side, kind: r.kind, hour: r.h, price: r.price, qty: r.qty, value: r.value, fee: r.fee, pnl: r.pnl, template: r.reason, prevHash: r.prev, hash: r.hash }));
  const v = await L.verifyChain(rows);
  console.log(a.id.padEnd(8), 'fills', String(stored.length).padStart(4), 'chain', v.ok ? 'ok' : 'BROKEN ' + v.reason, 'cash', book.cash, cr ? `line now ${cr.line} (tier ${cr.tier}, ×${cr.backing})` : 'no credit state');
}
console.log(`\n${total - bad}/${total} fills identical (one pass from ${new Date(bySym.BTC[0].t * 1000).toISOString().slice(0, 10)} vs chunked ticks)`);
console.log(`paper credit: ${lineChecked - lineBad}/${lineChecked} fills sized at the line in force, ${recomputes} daily recomputes replayed, ${changesChecked} kept line changes matched` + (lineBad ? `, ${lineBad} problem(s)` : ''));
process.exit(bad || lineBad ? 1 : 0);
