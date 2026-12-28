/* COPY of engine/src/lib/score.js (build.py). Edit the source, not this file. */
/* cat-lib · the public score of one desk agent, 0..1000. Pure and deterministic: the same inputs always give the same number.
   It is built only from what the engine already records; every part names its source. Nothing is estimated or invented.
     exam        max 200  Studio agent: 200 (deploy re-runs the exam and only a pass goes live). House rule agent: 100 (a fixed,
                          public playbook rule, not examined on unseen hours). AI agent: 0 (a model decides, nothing is examined).
     record      max 300  live paper record vs buy-and-hold of the same markets, counted from liveSince:
                          150 + 30 × (returnPct − holdPct), clamped to 0..300. 0 until at least one live trade has closed
                          (sitting in cash is not a record).
     fills       max 200  live fills whose sha256 chain recomputes right now: 2 points each (100 fills = full).
                          A broken chain counts only the rows before the break.
     days        max 200  whole days from liveSince to the agent's last processed hour: 200 × min(days, 30) / 30, rounded.
     risk        max 100  the live max drawdown of the agent's hourly marked paper book since liveSince (the same equity the record
                          part uses): 100 − 10 × maxDDPct, clamped to 0..100 (no drop = 100, a 10% drop or worse = 0).
                          0 until at least one live trade has closed, like the record part.
   score = sum of the parts, each rounded to a whole number and clamped to its own 0..max, total clamped to 0..1000. */
const HOUR_S = 3600, DAY_S = 86400;
export const SCORE = {
  max: 1000,
  exam: { max: 200, studio: 200, house: 100, ai: 0 },
  record: { max: 300, base: 150, perPt: 30 },
  fills: { max: 200, per: 2 },
  days: { max: 200, full: 30 },
  risk: { max: 100, perPt: 10 },
};
const clampInt = (x, lo, hi) => { const v = Math.round(Number.isFinite(x) ? x : 0); return v < lo ? lo : v > hi ? hi : v; };

// a = { kind: 'studio' | 'house' | 'ai', live: accStats of the live record or null, liveFills: live fills in the verified part of the
//       chain, chainOk: boolean, chainLength, liveSince: unix s, asOf: open time of the last processed hour (unix s) or null }
export function scoreOf(a) {
  const parts = [];
  const kind = a.kind === 'studio' || a.kind === 'house' || a.kind === 'ai' ? a.kind : 'house';
  parts.push({ name: 'exam', points: SCORE.exam[kind], max: SCORE.exam.max,
    source: kind === 'studio' ? 'exam passed at deploy: POST /api/studio/deploy re-runs the exam on unseen hours and only a pass goes live'
      : kind === 'house' ? 'house rule: a fixed, public playbook rule (GET /api/playbook), not examined on unseen hours'
        : 'AI agent: a language model decides each hour (GET /api/ai/calls), so there is no exam to pass' });

  const L = a.live, hasLive = !!(L && L.hours > 0 && L.closed >= 1 && Number.isFinite(L.returnPct) && Number.isFinite(L.holdPct));
  const vs = hasLive ? Math.round((L.returnPct - L.holdPct) * 100) / 100 : null;
  parts.push({ name: 'record', points: hasLive ? clampInt(SCORE.record.base + SCORE.record.perPt * vs, 0, SCORE.record.max) : 0, max: SCORE.record.max,
    source: hasLive ? `live paper record since liveSince: return ${L.returnPct}% vs buy-and-hold ${L.holdPct}% of the same markets (${vs >= 0 ? '+' : ''}${vs} pts) over ${L.hours} live hours and ${L.closed} closed trade${L.closed === 1 ? '' : 's'}, GET /api/agents/:id`
      : 'no closed live trade yet (GET /api/agents/:id, live stats)' });

  const fills = Math.max(0, Math.floor(Number(a.liveFills) || 0));
  parts.push({ name: 'fills', points: clampInt(fills * SCORE.fills.per, 0, SCORE.fills.max), max: SCORE.fills.max,
    source: `${fills} live fill${fills === 1 ? '' : 's'} in a sha256 chain recomputed now` + (a.chainOk === false ? ' (the chain breaks later: rows after the break do not count)' : '') + ', GET /api/verify/chain/:id' });

  const since = Number.isFinite(a.liveSince) ? a.liveSince : null, asOf = Number.isFinite(a.asOf) ? a.asOf : null;
  const days = since != null && asOf != null && asOf + HOUR_S > since ? Math.floor((asOf + HOUR_S - since) / DAY_S) : 0;
  parts.push({ name: 'days', points: clampInt((SCORE.days.max * Math.min(days, SCORE.days.full)) / SCORE.days.full, 0, SCORE.days.max), max: SCORE.days.max,
    source: `${days} whole day${days === 1 ? '' : 's'} live on the desk (liveSince to the last processed hour)` });

  const dd = hasLive && Number.isFinite(L.maxDDPct) ? Math.max(0, Math.round(L.maxDDPct * 100) / 100) : null;
  parts.push({ name: 'risk', points: dd == null ? 0 : clampInt(SCORE.risk.max - SCORE.risk.perPt * dd, 0, SCORE.risk.max), max: SCORE.risk.max,
    source: dd == null ? 'no closed live trade yet (GET /api/agents/:id, live stats)'
      : `live max drawdown ${dd}% of the hourly marked paper book since liveSince: 100 − 10 × ${dd}, GET /api/agents/:id (live.maxDDPct)` });

  const score = clampInt(parts.reduce((s, p) => s + p.points, 0), 0, SCORE.max);
  return { score, max: SCORE.max, parts };
}

