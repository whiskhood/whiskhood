// Unit test for the public agent score (run: node tests/score.test.mjs). Offline: hand-computed cases + a fixture-built record.
import { readFileSync } from 'node:fs';
import * as L from '../src/lib/cat.js';
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) pass++; else { failN++; console.log('FAIL', m); } };
const H = 3600, D = 86400;
const pts = (r, n) => r.parts.find((p) => p.name === n).points;
const sane = (r) => r.parts.length === 5 && r.parts.every((p) => Number.isInteger(p.points) && p.points >= 0 && p.points <= p.max && typeof p.source === 'string' && p.source)
  && r.parts.reduce((s, p) => s + p.max, 0) === 1000 && r.score === r.parts.reduce((s, p) => s + p.points, 0) && r.score >= 0 && r.score <= 1000 && Number.isInteger(r.score);
const live = (ret, hold, hours = 100, closed = 3, dd = 0) => ({ returnPct: ret, holdPct: hold, hours, closed, maxDDPct: dd });

// 1. a fresh studio agent: exam only
{
  const r = L.scoreOf({ kind: 'studio', live: null, liveFills: 0, chainOk: true, liveSince: 1000 * H, asOf: null });
  ok(sane(r) && r.score === 200 && pts(r, 'exam') === 200 && pts(r, 'record') === 0 && pts(r, 'days') === 0, 'fresh studio agent = 200: ' + JSON.stringify(r.parts.map((p) => p.points)));
}
// 2. hand-computed house agent: +1.5 pts vs hold → 150 + 45 = 195; 37 live fills → 74; 10 days → round(200*10/30) = 67;
//    max drawdown 2.35% → 100 − 23.5 = 76.5 → 77; total 100+195+74+67+77 = 513
{
  const since = 1000 * H, asOf = since + 10 * D - H;   // the last processed hour closes exactly 10 days after liveSince
  const r = L.scoreOf({ kind: 'house', live: live(2.5, 1.0, 100, 3, 2.35), liveFills: 37, chainOk: true, liveSince: since, asOf });
  ok(sane(r) && pts(r, 'exam') === 100 && pts(r, 'record') === 195 && pts(r, 'fills') === 74 && pts(r, 'days') === 67 && pts(r, 'risk') === 77 && r.score === 513, 'house hand check 513: ' + r.score);
  ok(/2\.5% vs buy-and-hold 1%/.test(r.parts.find((p) => p.name === 'record').source), 'record source names both numbers');
}
// 3. clamps: far ahead / far behind, many fills, long life; AI agent gets 0 for exam
{
  const big = L.scoreOf({ kind: 'studio', live: live(40, 2), liveFills: 5000, chainOk: true, liveSince: 0, asOf: 400 * D });
  ok(sane(big) && big.score === 1000, 'maximum = 1000 (no drawdown → risk 100): ' + big.score);
  const low = L.scoreOf({ kind: 'ai', live: live(-30, 5), liveFills: 3, chainOk: true, liveSince: 0, asOf: 2 * D - H });
  ok(sane(low) && pts(low, 'exam') === 0 && pts(low, 'record') === 0 && pts(low, 'fills') === 6 && pts(low, 'days') === 13, 'ai agent far behind hold: ' + JSON.stringify(low.parts.map((p) => p.points)));
  const nan = L.scoreOf({ kind: 'nonsense', live: { returnPct: NaN, holdPct: 1, hours: 5, closed: 2 }, liveFills: -4, chainOk: true, liveSince: null, asOf: null });
  ok(sane(nan) && nan.score === 100, 'bad inputs are clamped, never NaN: ' + nan.score);
  const idle = L.scoreOf({ kind: 'ai', live: live(0, -5, 140, 0), liveFills: 0, chainOk: true, liveSince: 0, asOf: 0 });
  ok(sane(idle) && pts(idle, 'record') === 0, 'no closed live trade → record 0, even when cash beat a falling market');
}
// 4. risk: 100 − 10 × live max drawdown, clamped; 0 until a live trade has closed; no repayments part any more
{
  const risk = (dd, closed = 3) => L.scoreOf({ kind: 'studio', live: live(1, 0, 100, closed, dd), liveFills: 10, chainOk: true, liveSince: 0, asOf: 5 * D }).parts.find((p) => p.name === 'risk');
  ok(risk(0).points === 100 && risk(0).max === 100, 'no drawdown → 100');
  ok(risk(3.3).points === 67 && /3\.3%/.test(risk(3.3).source) && /maxDDPct/.test(risk(3.3).source), '3.3% drawdown → 67, source names it: ' + risk(3.3).source);
  ok(risk(9.99).points === 0 && risk(10).points === 0 && risk(37).points === 0, '10% or worse → 0 (9.99 → 0.1 → 0)');
  ok(risk(0.04).points === 100 && risk(0.05).points === 100 && risk(0.06).points === 99, 'rounding: 0.05% → 99.5 → 100, 0.06% → 99');
  const none = risk(1, 0);
  ok(none.points === 0 && /no closed live trade/.test(none.source), 'no closed live trade → 0');
  ok(risk(NaN).points === 0 && risk(-2).points === 100, 'NaN drawdown → 0, a negative input is read as 0%');
  const r = L.scoreOf({ kind: 'studio', live: live(1, 0), liveFills: 10, chainOk: true, liveSince: 0, asOf: 5 * D });
  ok(!r.parts.some((p) => p.name === 'repayments') && r.parts.map((p) => p.name).join() === 'exam,record,fills,days,risk', 'parts: exam, record, fills, days, risk');
}
// 5. a broken chain is said in the source; rounding is deterministic (half-points)
{
  const r = L.scoreOf({ kind: 'house', live: live(0.01, 0.0), liveFills: 1, chainOk: false, liveSince: 0, asOf: 0 });
  ok(sane(r) && pts(r, 'record') === 150 && /breaks/.test(r.parts.find((p) => p.name === 'fills').source), 'tiny edge rounds to 150 (0.3 pts), broken chain noted');
  const a = L.scoreOf({ kind: 'house', live: live(1.25, 1.0), liveFills: 0, chainOk: true, liveSince: 0, asOf: 0 }), b = L.scoreOf({ kind: 'house', live: live(1.25, 1.0), liveFills: 0, chainOk: true, liveSince: 0, asOf: 0 });
  ok(JSON.stringify(a) === JSON.stringify(b) && pts(a, 'record') === 158, 'same input → same output (150 + 7.5 → 158)');
}
// 6. from a real record: a fixture backtest's stats feed the score like the engine's card does
{
  const fx = JSON.parse(readFileSync(new URL('./fixtures/candles.json', import.meta.url)));
  const rule = { ...L.PLAYBOOK_BY_ID.breakout20.rule, markets: Object.keys(fx.markets) };
  const from = fx.end - 500 * H, bt = L.backtest(rule, L.makeData(fx.markets), { from, to: fx.end, reasons: true });
  const r = L.scoreOf({ kind: 'house', live: bt.stats, liveFills: bt.fills.length, chainOk: true, liveSince: from, asOf: fx.end });
  ok(bt.stats.closed > 0, 'fixture record has closed trades');
  const want = 100 + Math.min(300, Math.max(0, Math.round(150 + 30 * Math.round((bt.stats.returnPct - bt.stats.holdPct) * 100) / 100))) + Math.min(200, bt.fills.length * 2) + Math.round(200 * Math.min(Math.floor(500 * H / D), 30) / 30)
    + Math.min(100, Math.max(0, Math.round(100 - 10 * bt.stats.maxDDPct)));
  ok(sane(r) && r.score === want, `fixture record: score ${r.score} = ${want} (return ${bt.stats.returnPct}% vs hold ${bt.stats.holdPct}%, ${bt.fills.length} fills, 20 days, drawdown ${bt.stats.maxDDPct}%)`);
}
console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
