/* COPY of engine/src/lib/credit.js (build.py). Edit the source, not this file. */
/* cat-lib · paper credit. Every cat has a paper credit line in USD (paper money, never a loan, nothing on chain), set from its
   public score (score.js). Pure and deterministic: the engine, the browser and tests/determinism.mjs use these same functions.
     tier (score at the recompute)   base line
       1 Kitten    0 – 299            $10,000   (= START_EQUITY, the paper book every cat starts with)
       2 Tomcat    300 – 499          $25,000
       3 Prowler   500 – 699          $50,000
       4 Panther   700 – 849          $100,000
       5 Lion      850 – 1000         $250,000
     owner backing (Studio cats only, the owner account's plan at the recompute): Free ×1, Holder ×1.5, Pro ×2.
     House cats and Nyx have no owner: ×1.        line = base × backing
   Every cat starts at $10,000 (×1). At each 00:00 UTC (once the hourly candle that closes at 00:00 is processed) the line is set again
   from the score at that moment; it can go down as well as up. A new line applies to entries from the next hour on.
   Sizing: the desk runs every cat's book per $10,000 (START_EQUITY), so every rule decision, percentage, hash and the score stay
   the same whatever the line. A fill at the cat's line, in dollars, is  value × line / 10,000  (pnl and qty the same way), with
   the line in force when the position was opened. So a $25,000 line means positions 2.5 times the $10,000 book's. */
import { START_EQUITY } from './backtest.js?v=29ceee54eb';

const DAY_S = 86400, HOUR_S = 3600;
export const CREDIT = {
  start: START_EQUITY,
  tiers: [
    { tier: 1, name: 'Kitten', min: 0, line: 10000 },
    { tier: 2, name: 'Tomcat', min: 300, line: 25000 },
    { tier: 3, name: 'Prowler', min: 500, line: 50000 },
    { tier: 4, name: 'Panther', min: 700, line: 100000 },
    { tier: 5, name: 'Lion', min: 850, line: 250000 },
  ],
  backing: { free: 1, holder: 1.5, pro: 2 },
  changesKept: 10,
};

// the tier of a score (whole number 0..1000; anything else is clamped)
export function creditTier(score) {
  const s = Math.max(0, Math.min(1000, Math.floor(Number.isFinite(Number(score)) ? Number(score) : 0)));
  let t = CREDIT.tiers[0];
  for (const x of CREDIT.tiers) if (s >= x.min) t = x;
  const next = CREDIT.tiers[t.tier] || null;
  return { tier: t.tier, name: t.name, base: t.line, min: t.min, max: next ? next.min - 1 : 1000 };
}
// owner backing: only a Studio cat has an owner; plan = 'free' | 'holder' | 'pro' (anything else counts as free)
export function backingOf(kind, plan) { return kind === 'studio' ? CREDIT.backing[plan] || 1 : 1; }
export function creditLine(score, kind, plan) {
  const t = creditTier(score), m = backingOf(kind, plan);
  return { score: Math.max(0, Math.min(1000, Math.floor(Number(score) || 0))), tier: t.tier, name: t.name, base: t.base,
    plan: kind === 'studio' ? (CREDIT.backing[plan] ? plan : 'free') : null, backing: m, line: t.base * m };
}
// h = open time of an hourly candle: true when that candle closes at 00:00 UTC (the daily recompute follows it)
export const isRecomputeHour = (h) => (h + HOUR_S) % DAY_S === 0;
// the next 00:00 UTC strictly after t (unix s)
export const nextRecompute = (t) => Math.floor(t / DAY_S) * DAY_S + DAY_S;

// the credit state the engine keeps per cat (agents.st.credit). at = unix s.
export function creditStart(at) {
  const t = CREDIT.tiers[0];
  return { line: t.line, base: t.line, tier: t.tier, name: t.name, backing: 1, plan: null, score: null, since: at, checkedAt: null,
    changes: [{ at, line: t.line, base: t.line, tier: t.tier, name: t.name, backing: 1, plan: null, score: null, why: 'start' }] };
}
// one daily recompute: c = the state before, r = creditLine(...), at = the 00:00 UTC it belongs to. Returns the new state.
export function creditRecompute(c, r, at) {
  const prev = c || creditStart(at), changed = r.line !== prev.line || r.tier !== prev.tier || r.backing !== prev.backing;
  const out = { ...prev, line: r.line, base: r.base, tier: r.tier, name: r.name, backing: r.backing, plan: r.plan, score: r.score, checkedAt: at };
  if (changed) out.changes = [...(prev.changes || []), { at, line: r.line, base: r.base, tier: r.tier, name: r.name, backing: r.backing, plan: r.plan, score: r.score,
    why: r.line > prev.line ? 'up' : r.line < prev.line ? 'down' : 'same line' }].slice(-CREDIT.changesKept);
  return out;
}
// dollars of a $10,000-book amount at a credit line (null stays null); line missing = the $10,000 start
export const lineScale = (line) => (Number(line) > 0 ? Number(line) : START_EQUITY) / START_EQUITY;
export function atLine(x, line, dp = 2) {
  if (x == null || !Number.isFinite(Number(x))) return null;
  const f = 10 ** dp, l = Number(line) > 0 ? Number(line) : START_EQUITY;
  return Math.round(((Number(x) * l) / START_EQUITY) * f) / f;
}
