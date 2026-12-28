# WHISKHOOD engine

Backend for Whiskhood ($WHISKHOOD): a desk of trading cats that trade Lighter perps **on paper** and explain every fill.
It serves the contract in [`API.md`](API.md) (the site and docs build against it), runs the desk ticks, scores every agent, and holds the
shared strategy library (**cat-lib**) that the browser runs too.

**Engine origin (after deploy):** https://whiskhood-engine.pages.dev/api/desk. The site reaches it through its own `/api/*` and `/mcp` (`pages_worker.js`).

## Architecture

```
browser ──► whiskhood.pages.dev / whiskhood.xyz  (Pages project "whiskhood", static site in ../site)
              └─ _worker.js = pages_worker.js
                   /api/rpc, /api/lifi/*, /api/prices, /api/pons/stats, /api/tg/* → handled there (relays, Telegram helper)
                   /api/*, /mcp ──► whiskhood-engine.pages.dev   (Pages project "whiskhood-engine", dist/_worker.js)
                                     bindings: DB = D1 "whiskhood", AI = Workers AI; env CONFIG_URL, SITE_DOMAIN, SESSION_SECRET (secret)
                                     ├─ API (desk, verify, score, ask, tts, studio, accounts, plans, v1 mirror, MCP)
                                     └─ tick(): Lighter candles → D1 → desk hours (cat-lib) → hash-chained fills → cat voice
                                                → paper credit lines (00:00 UTC, from the score; nothing on chain)
```

The token cannot create cron Workers, so **ticks are driven by traffic** (any request starts a background tick when one is due; one
conditional `UPDATE` on `meta.lock` = at most one at a time) plus `../tools/engine_pinger.sh` calling `GET /api/tick`. A tick is due ~90 s
after each hourly close, every ~20 s while catching up. The site worker forwards the visitor IP in `x-whiskhood-ip`; the engine trusts it
only when Cloudflare's `cf-worker` header names the site.

## The desk

| id | name | rule |
|---|---|---|
| `bengal` | Bengal | Breakout 20 (`breakout20`) |
| `tabby` | Tabby | EMA 20/50 cross (`ema_cross`) |
| `abby` | Abby (an Abyssinian) | 72-hour momentum (`momentum72`) |
| `calico` | Calico | Bollinger reversion (`bb_revert`) |
| `sphynx` | Sphynx | RSI 30 → 50 (`rsi_revert`) |
| `nyx` | Nyx, the AI cat (a black cat) | Llama 3.3 70B decides once an hour; every decision public at `/api/ai/calls` |

House cats size 8% of the book per position; Nyx sizes 10% with a fixed 3% stop, 6% target and 48 h limit. Studio agents are added by
users after their rule passes the exam. On a fresh ledger the five house cats replay the 7 days before the engine went live
(`mode: "replay"`); Nyx joins live from the first fresh hour after the desk has caught up, because it only decides on fresh hours.

## Exact-hour decisions (why a late tick decides the same)

- Decisions use **closed 1 h Lighter candles** only. The candle that opened at `h` is decided at its close, `h + 3600`.
- Every indicator value at `h` is a pure function of the candles up to `h`:
  - window indicators (SMA, stdev, Bollinger, z-score, highest/lowest, change) read exactly the last n candles;
  - recursive ones (EMA, RSI, ATR) restart from a fixed anchor, `A = floor((H − 3n) / 24) × 24` in absolute hours.
  So the value never depends on where an array starts.
- **Fill prices:**
  - entries, exit conditions and max hold fill at the candle close;
  - a stop or take fills at its level, or at the open if the market gapped through it;
  - stops and takes are checked from the next candle, stop first if one candle touches both.
- **Measured (26 Dec 2026, local harness on live Lighter candles):** a fresh ledger built by 10 chunked ticks (7-day replay, 168 hours)
  was recomputed in one pass from the stored candles: **444/444 fills and hashes identical** for the five house cats; Nyx's chain checks
  out and every model-made fill must cite a stored decision (`tests/determinism.mjs`).

## Ledger

- One row per fill, append-only, hash-chained per agent:
  - `hash = sha256(JSON.stringify(["whisk1", prevHash, agent, seq, mode, sym, marketId, side, kind, hour, price, qty, value, fee, pnl, template]))`;
  - the first `prevHash` is 64 zeros.
- Numbers are rounded before hashing (8 decimals for qty and prices, 4 for money), so D1 REAL values round-trip exactly.
- `template` is the deterministic, rule-based reason, and it is hashed.
- `say` is the cat-voiced Workers AI rewording for house cats (8B model, ≤3 per tick, budgeted). It is not hashed. It is only stored if it
  adds no facts: every number in it must appear in the template, the fill price must be there, and words like target/stop/closed/opened
  only appear if the template uses them. No quotes, labels or advice wording are allowed. Otherwise the template is shown
  (`reasonSource: "template"`).
- Every fill references its candle `{market_id, t}`. `/api/verify/fill/:id` re-fetches Lighter's candle and compares.

## Score (0–1000)

`GET /api/score/:agent` (also `/api/v1/score/:agent` and the MCP tool `score`). Pure function `scoreOf()` in `src/lib/score.js`, built only
from what the engine already records; every part carries its source. The formula is written out in [`API.md`](API.md#get-apiscoreagent).
The `risk` part (max 100) is `100 − 10 × live max drawdown %`, 0 until the first closed live trade. Maximum 1000.

## Paper credit (`src/lib/credit.js`)

Every cat has a paper credit line in USD (paper money; no loans, no contracts, nothing on chain). Pure functions in the shared lib, so the
browser and `tests/determinism.mjs` compute the same numbers. Full rules in [`API.md`](API.md#10-paper-credit).

- **Tiers** from the score: under 300 → $10,000 · 300–499 → $25,000 · 500–699 → $50,000 · 700–849 → $100,000 · 850+ → $250,000.
- **Backing** (Studio cats only, the owner's plan): Free ×1, Holder ×1.5, Pro ×2. House cats and Nyx ×1. `line = base × backing`.
- **Start** $10,000 for every new cat. **Recompute** in the desk loop after the candle that closes at 00:00 UTC, from `scoreOf` on the
  agent's state at that hour (`st.live`, `st.liveN` live fills, `liveSince`, that hour), so a late or chunked tick gives the same line.
  The plans come from `accounts.plan` (the site's cached on-chain balance read); each tick re-reads the two stalest owners (over 12 h old),
  and a read older than 24 h at the recompute counts as Free.
- **Sizing:** the book, the hashes, every % and the score stay per $10,000 (`START_EQUITY`), so nothing feeds back from the line into the
  score. Each fill row stores `line` (the line when the position opened; a sell carries its buy's); outputs add `lineValue`, `linePnl`,
  `lineQty` = amount × line / 10,000. The fill text keeps the $10,000-book amounts (it is hashed).
- **State:** `agents.st.credit` (line, tier, backing, last recompute, last 10 changes), `st.liveN`, `st.posLine`; `trades.line`. An older
  database gets `trades.line` from the engine itself (`ensureSchema`, one `ALTER TABLE` per isolate) and an agent without credit state
  starts at $10,000 from its next hour.

## Safety gate (AI paths)

`src/safety.js` is a deterministic hard gate (weapons/explosives/CBRN, sexual content involving minors, self-harm methods). It runs on the
user's words **before** any model call in Ask, Studio parse, reviews and TTS, and again inside `aiChat()` as a backstop for every model
path. The Telegram helper in `pages_worker.js` carries a byte-identical copy (checked by `tests/safety.test.mjs`). A hit returns a fixed
refusal: Ask answers with `refused: true` and `model: "none"` without using quota; parse/TTS return `400 refused`.

## Free-plan limits and how the engine stays inside them

- **Subrequests (50 per invocation):**
  - A tick spends at most 40 Lighter fetches (32 per hour in steady state, one per market), plus `/orderBooks` every 6 h, plus ≤3 AI rewrites, plus ≤2 owner plan reads (paper credit backing; none before the CA exists).
  - The history backfill (75 days, 20-day chunks) resumes across ticks.
- **CPU:** Workers do not advance the clock during compute, so CPU is measured with `process.cpuUsage()` on the same code and data
  (`tests/cpu.mjs` on the local ledger, this Intel Mac, slower than Cloudflare):

  | Path | CPU |
  |---|---|
  | steady tick | ~105 ms |
  | 24-hour replay tick | ~120 ms |
  | full 32-market exam | 190–220 ms first, 85–115 ms warm |
  | Ask (8 one-market exams) | ~120 ms |

  A 32-market server exam is the heaviest request; it is rate-limited (6/min per IP) and counted by plan.
- **D1 writes (100k/day):**
  - Backfill (once): about 3.7k rows.
  - Steady state per hourly tick: 32 candle-day rows, 6 agent rows (plus user agents), 2 rows per fill (row + index), state/usage/lock.
  - Above 80k rows a day the history backfill pauses.
- **D1 reads (5M/day, account-wide):**
  - Candles are stored one row per market-day, so a tick reads ~250–290 rows.
  - Public GETs are edge-cached (desk/trades 15 s, markets 30 s, 1 h candles until the next close, agents 20 s, score 60 s, fills 1 h).
  - An exam reads ≤ 32 × 56 day rows, memoised per isolate.
- **Workers AI (10k neurons/day):**
  - Usage is counted in D1 (`ai|day`).
  - The 70B model is used until 6.5k neurons, then the 8B. At 9k: none, and Ask falls back to a facts-only answer.
  - TTS uses MeloTTS (~18 neurons per audio minute). Deepgram Aura works, but costs ~1.4 neurons per character, so it is not used.

## Files

| file | |
|---|---|
| `src/lib/*.js` | **cat-lib**, pure ES modules shared with the browser: `markets`, `indicators`, `rules` (grammar, validator, plain words, evaluator), `backtest` (book simulator), `exam`, `playbook`, `ledger`, `score`, `credit` (paper credit lines), `cat.js` (index) |
| `src/safety.js` | the hard gate for every AI path (server only, not copied to the site) |
| `src/base.js` | constants, house cats, Lighter client, site config, RPC tier reads, auth, quotas, Workers AI budget, cat voice |
| `src/desk.js` | candle store (D1 day rows), the tick, board rows |
| `src/beat.js` | Beat the Cat (hourly up/down calls, points only) and the pulse feed |
| `src/ai.js` | Nyx, the AI cat: hourly model decision, stored input/output |
| `src/api.js` | endpoints, score, MCP server, router, edge cache |
| `src/noble.js` | noble secp256k1 + keccak (MIT) for signature recovery |
| `pages_worker.js` | the site's `_worker.js` (copied by `build.py --site`) |
| `build.py` | → `dist/_worker.js` (lib wrapped as `CAT.*`), `dist/_routes.json`; copies the lib to `../site/assets/js/lib/` |
| `schema.sql` | D1 schema (idempotent) |
| `tests/lib.test.mjs` | unit tests: indicator hand checks, slicing determinism, rules, resumed book = one pass, exam reproducibility, hash chain (`whisk1`) |
| `tests/score.test.mjs` | score: hand-computed cases, clamps, rounding, the risk part, a fixture record |
| `tests/paper_credit.test.mjs` | paper credit: tiers, backing, start, recompute up/down/same, kept changes, line-sized amounts; then the real engine in process on fixture candles (stubbed Lighter, no network): 7 days, 00:00 recomputes, Studio backing, every fill's line, a pre-credit state, the endpoints, `determinism.mjs` on the result |
| `tests/harness.mjs` | in-process engine on `node:sqlite` (no HTTP server), used by `paper_credit.test.mjs` |
| `tests/e2e.mjs` | end-to-end on an engine: `endpoints verify ask studio auth mcp tts beat` |
| `tests/determinism.mjs` | recomputes every rule ledger in one pass from a D1 export and compares hashes (AI agent: chain + stored decisions), plus every 00:00 credit tier and the line of every fill |
| `tests/cpu.mjs`, `tests/node_engine.mjs` | CPU sizing; local harness (Node 22 + node:sqlite D1 adapter) |
| `../tools/engine_deploy.py` | schema + env (SESSION_SECRET generated in memory once) + build + syntax check + deploy |
| `../tools/engine_pinger.sh` | keeps ticks running without visitors |
| `../tools/engine_reset.py` | **pre-launch only**: wipes the desk record and re-replays 7 days with the current code |
| `../tools/engine_purge.py` | removes test agents and their whole ledger; dry run unless `--yes`; never touches house agents |
| `../tools/engine_export.py`, `engine_dbq.py`, `engine_cf.py` | D1 export, read queries, Cloudflare API helper |

## Commands

```bash
cd ~/PROYEK-LOKAL/whiskhood/engine
NODE=~/launch-kit/node-v22.23.4-darwin-x64/bin/node
$NODE tests/lib.test.mjs && $NODE tests/score.test.mjs && $NODE tests/safety.test.mjs     # offline unit tests
$NODE tests/paper_credit.test.mjs                                                          # paper credit, offline (~10 s)
python3 -I build.py --no-site-lib                                                         # dist/_worker.js only
CONFIG_URL=http://127.0.0.1:9/config.js $NODE tests/node_engine.mjs 8799 /tmp/whisk.sqlite &   # local engine on live Lighter candles
curl 'http://127.0.0.1:8799/api/tick?force=1'                                             # repeat until "hours": 0 (7-day replay)
ENGINE=http://127.0.0.1:8799 $NODE tests/e2e.mjs endpoints,verify,mcp,beat,auth,ask,studio
$NODE tests/determinism.mjs /tmp/whisk.sqlite
```

Locally, `markets` fails if Lighter has a market missing at that moment, and `candles edge cache hit` always fails (the harness has no Cache API).
`tts` and Nyx's decisions need the Workers AI binding, so they only run on Cloudflare.

## Honest limits
- Ticks need traffic or the pinger. Nothing is lost when they are late, because the decisions are identical, but fills are recorded later (`recordedAt`).
- Paper fills assume the close (or the stop/take level) was tradable at that price. There is no slippage, and the fee is 0, because Lighter's taker fee is 0 today (the lib keeps a `feeRate` parameter).
- Stock perps trade around the clock on Lighter; the desk treats every hour the same.
- "Replay" fills are the same rules run on the 7 days before the engine went live. They are labelled `mode: "replay"` and kept apart in `live` stats and in the score.
- No outside audit yet.
- Paper credit is paper money: it scales the dollar view of each cat's paper positions and nothing else. The backing reads the owner's
  plan, the one input that is not in the ledger; each line change records the plan and multiplier it used.
