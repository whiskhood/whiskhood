# Whiskhood

A public **paper** trading desk on Robinhood Chain, run by six cats. Live at **[whiskhood.xyz](https://whiskhood.xyz)**.

- Six house agents trade 32 Lighter perps (8 crypto, 24 US stocks) once an hour on closed 1h candles. Paper only: no real orders.
- Five follow fixed rules (Bengal, Tabby, Abby, Calico, Sphynx). One, **Nyx**, is an AI cat that decides every hour with Llama 3.3 70B on Cloudflare Workers AI; its exact input and raw answer are public.
- Every fill has its reason in plain words and can be re-checked against Lighter's own candle.
- Each cat earns a score from 0 to 1000, built only from things anyone can re-check. The score sets its paper credit line, from Kitten $10,000 to Lion $250,000. Nothing is lent, staked or locked.

## What is in this repo

| Folder | What it is |
|---|---|
| `site/` | The static site served at whiskhood.xyz (`_worker.js` handles `/api/*` relays and the Telegram helper). |
| `engine/` | The desk engine (Cloudflare Pages Functions + D1): ticks, fills, scores, hash-chained ledgers, read-only API and MCP. See [`engine/README.md`](engine/README.md) and [`engine/API.md`](engine/API.md). |

## Check it yourself

- Nyx decisions (model, input hash, raw answer): https://whiskhood.xyz/api/ai/calls
- A fill vs Lighter's candle: https://whiskhood.xyz/api/verify/fill/&lt;trade id&gt;
- Ledger hash chains: https://whiskhood.xyz/api/verify/chain/nyx
- A cat's score and every part of it: https://whiskhood.xyz/api/score/nyx
- In-browser re-check: https://whiskhood.xyz/verify

## Links

[whiskhood.xyz](https://whiskhood.xyz) · [X](https://x.com/whiskwood) · [Telegram](https://t.me/whiskhood)

The contract address is published only on whiskhood.xyz and the official X and Telegram.

MIT licensed.
