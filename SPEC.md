# Market Pulse — Specification

A minimal, browser-only dashboard that displays financial instruments side-by-side across four categories — **Energy & Metals** (Copper, Brent crude), **US Treasuries** (10Y, 30Y yields), **Scarce Assets** (Bitcoin, Gold), and **Currencies** (USD/JPY, US Dollar Index). The dollar-priced instruments can be displayed in USD (default), CAD or INR. A collapsed "Today's read" row carries a short daily note, written by Claude from the day's figures in CI, that puts the numbers in context for a lay reader. Designed to run entirely as a static SPA — no backend, no API keys in the browser, no auth.

---

## 1. Goals & Non-Goals

### Goals
- Single-page dashboard showing live or near-live prices for the eight instruments above.
- Zero-config setup: clone, install, run. No API keys, no server.
- Honest about data freshness: live where possible, clearly labeled as delayed otherwise.
- Robust to API hiccups: a failed tile must not break the others.
- Optional display of the dollar-priced instruments in CAD or INR, converted at a live-fetched rate that the UI discloses.
- Deployable as static files to Netlify, Vercel, GitHub Pages, or Cloudflare Pages.
- A daily snapshot log of every instrument's close, kept in the repo (§3.6), and a daily LLM-written note generated from it in CI (§3.8) and shown in the dashboard (§5.7) — context for a lay reader, produced without any key or call from the browser.

### Non-Goals
- Historical charting beyond a small sparkline and the single-instrument range chart a tile expands into (§5.9).
- User accounts, watchlists, or per-user persistence.
- Trading, alerts, or notifications.
- Mobile-first layout (desktop-first is fine; should not break on mobile but no special tuning required).
- Real-time tick streaming for non-BTC instruments (free-tier limitation; out of scope).
- Commentary generated in the browser or on demand: the note is a static file produced once a day; the dashboard only reads it.

---

## 2. Tech Stack

| Layer | Choice | Reason |
|---|---|---|
| Build tool | **Vite** | Fastest cold start, simple static output. |
| CI scripts | **Node 20, plain ESM** + `@anthropic-ai/sdk` (devDependency) | The daily snapshot/commentary job (§3.6–3.8). The SDK never enters the browser bundle. |
| Framework | **React 18 + TypeScript** | Component model fits the eight-tile layout; TS catches the kinds of bugs that show up in API parsing. |
| Styling | **Plain CSS or inline styles** | The design is custom and small; a utility framework is overkill. Tailwind is acceptable if the implementer prefers it. |
| State | **`useState` + `useEffect`** | No global state needed. |
| Charts | **Hand-rolled SVG** | One small sparkline component, ~30 lines. No chart library dependency. |
| HTTP | **Native `fetch`** | No axios, no react-query. |
| Fonts | **Google Fonts**: `Instrument Serif` (display, italic) + `JetBrains Mono` (body, numerics) + `Source Serif 4` (prose of the daily and editor's notes, §5.7) | |

No backend. No environment variables. No build-time secrets.

---

## 3. Data Sources

All data sources are free and require no API key. Only Yahoo Finance is reached through a public CORS proxy because it does not send `Access-Control-Allow-Origin` headers; Coinbase and CoinGecko send permissive CORS headers and are called directly.

### 3.1 CORS proxy

Yahoo sends no CORS headers, so its requests are proxied. The **primary** is a self-hosted Cloudflare Worker (`worker/` — deploy with `npx wrangler deploy`): pinned to Yahoo's v8 chart endpoint only, origin-locked to the deployed dashboard's domain plus localhost (`ALLOWED_ORIGINS` in `worker/index.js`), and edge-cached for 120s so any number of visitors produce at most one Yahoo fetch per symbol per TTL per edge location. The free public proxies stay in the rotation as fallback so a fresh clone works with zero deploys (deployed forks run on the fallbacks until they deploy their own worker):

```ts
const PROXIES = [
  "https://market-pulse-proxy.<subdomain>.workers.dev/?url=", // self-hosted primary
  "https://corsproxy.io/?",            // free tier is localhost/dev-only since mid-2026; 403s fast in prod
  "https://api.allorigins.win/raw?url=", // valid but slow / occasionally 5xx
  "https://api.codetabs.com/v1/proxy?quest=", // throttled by Yahoo edge
];
```

Each Yahoo fetch walks the rotation, **validating the parsed JSON inside the loop** (a `200` with a non-Yahoo body falls through to the next proxy), caps each attempt at 8s with an `AbortController`, and retries the whole rotation once after ~700ms. See `fetchYahooOnce` / `fetchYahoo` in `src/lib/fetchers.ts`.

The worker is optional infrastructure, not a dependency: the app must keep working (on the public fallbacks) when the first entry is unreachable, preserving the clone-and-run goal in §1.

Besides the browser origin lock, the worker has one server-to-server path: a request with **no** `Origin` header is answered if it carries the `MP_PROXY_TOKEN` secret (`npx wrangler secret put MP_PROXY_TOKEN`) in an `X-MP-Token` header, compared in constant time. This exists only for the daily snapshot job (§3.6), whose GitHub runner IPs Yahoo tends to block. A token presented alongside a disallowed `Origin` is still rejected; an unset secret disables the path.

**Known risk:** the public fallbacks are free services and can rate-limit or go offline simultaneously — history: all three did in July 2026, which is what motivated the worker. See §9.

### 3.2 Bitcoin — Coinbase (live, no proxy)

**Endpoint:**
```
GET https://api.coinbase.com/v2/prices/BTC-USD/spot
```

**Response shape:**
```json
{ "data": { "base": "BTC", "currency": "USD", "amount": "62000.00" } }
```

Sends `Access-Control-Allow-Origin: *`. Call directly from the browser.

### 3.3 Bitcoin 24h history — CoinGecko (for sparkline + 24h change)

**Endpoint:**
```
GET https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=1
```

**Response shape:**
```json
{ "prices": [[timestamp_ms, price], ...], "market_caps": [...], "total_volumes": [...] }
```

Use `prices[0][1]` as the 24h-ago reference for computing change. Use the full array as sparkline data. CORS-enabled, no key required.

**Rate limit:** ~10–30 req/min on the free tier. Polling this once every 5 minutes keeps usage trivial.

### 3.4 Copper, Brent, Treasuries, Gold, FX — Yahoo Finance (15-min delayed, via proxy)

**Endpoint pattern:**
```
GET https://query1.finance.yahoo.com/v8/finance/chart/{SYMBOL}?interval=1d&range=1mo
```

| Instrument | Symbol |
|---|---|
| Copper | `HG=F` |
| Brent Crude | `BZ=F` |
| US 10-Year Treasury Yield | `^TNX` |
| US 30-Year Treasury Yield | `^TYX` |
| Gold | `GC=F` |
| USD/JPY exchange rate | `JPY=X` |
| US Dollar Index (DXY) | `DX-Y.NYB` |
| USD/CAD rate — currency picker, not a tile | `CAD=X` |
| USD/INR rate — currency picker, not a tile | `INR=X` |

The last two back the currency picker (§5.6) rather than a tile. They are fetched only while that currency is selected, through the same rotation/retry/last-good machinery as the tiles, so USD — the base — costs no request at all.

**Response shape (abridged):**
```json
{
  "chart": {
    "result": [{
      "meta": {
        "regularMarketPrice": 4.521,
        "chartPreviousClose": 4.498,
        "previousClose": 4.498,
        "regularMarketTime": 1734567890,
        "symbol": "HG=F"
      },
      "timestamp": [1731000000, ...],
      "indicators": {
        "quote": [{
          "close": [4.48, 4.50, ...],
          "open": [...], "high": [...], "low": [...], "volume": [...]
        }]
      }
    }]
  }
}
```

Extract:
- Current price: `result.meta.regularMarketPrice`
- Reference for change: the **previous trading day's close, derived from the bars** — the last non-null `close` whose `timestamp` falls on an earlier UTC day than `regularMarketTime`. `meta.chartPreviousClose` is **not** the prior day's close: it is the close before the requested range began (≈ a month ago for `range=1mo`), and using it made every tile's change row a month-over-month move (issue #7, fixed Aug 2026). It survives only as a fallback when every bar is from the quote's own day.
- Sparkline data: `result.indicators.quote[0].close`, filtered for non-null values
- Last update timestamp: `result.meta.regularMarketTime * 1000`

### 3.5 `^TNX` quirk — must handle

Yahoo has historically reported `^TNX` two different ways:
- As a percentage directly (e.g. `4.53` for 4.53%)
- As percentage × 10 (e.g. `45.3` for 4.53%)

**Required handling:** after fetching, if the raw price is greater than 20, divide price, previousClose, and the full history array by 10. This auto-detects the convention without hardcoding either.

```ts
const divisor = key === "tnx" && raw.price > 20 ? 10 : 1;
```

### 3.6 Daily snapshot log (CI, not the browser)

The dashboard's own fetching is untouched by this section — the tiles keep `range=1mo` and the 30-day sparkline. Separately, `scripts/snapshot.mjs` runs in GitHub Actions (`.github/workflows/daily-commentary.yml`, cron `13 22 * * 1-5` — weekdays, after the last US session close in both summer and winter, off the top of the hour — plus `workflow_dispatch` for manual catch-up) and records the last settled session's closes for later trend analysis and the LLM-written commentary (issue #6). GitHub delays scheduled runs on public repos by minutes to hours (up to 8h observed, issue #8), so nothing below depends on *when* the run happens.

What it does:
- Fetches `interval=1d&range=1y` for thirteen Yahoo symbols — the nine in §3.4 (seven tiles + `CAD=X`/`INR=X`) and four **context series** that are never shown on the dashboard but are given to the commentary model as cross-checks (§3.8): `^GSPC` (S&P 500, key `spx`), `^FVX` (5-year Treasury yield, `fvx`), `^MOVE` (Treasury-market volatility, `move`) and `^VIX` (`vix`) — serially with a 400ms gap, trying Yahoo directly → the worker with `X-MP-Token` (§3.1; only if `MP_PROXY_TOKEN` is set) → `allorigins` → `codetabs`, with a 10s timeout per attempt and the JSON validated per attempt. Then Coinbase spot and CoinGecko's 24h reference for BTC, as in §3.2–3.3.
- Applies the same `^TNX`/`^TYX` ÷10 heuristic as §3.5, to `^FVX` as well.
- For the ten exchange-traded instruments, records the **last settled daily bar**: the bar whose session end — 17:00 New York for the CME/ICE contracts and the dollar index, 15:00 Chicago for the yield indices, 16:00 local for the S&P 500, MOVE and the VIX (`SESSION_CLOSE_HOUR` in `snapshot-lib.mjs`), resolved in the exchange's own zone so daylight time is handled — is at or before the run time, with `ts` set to that session end. `meta.regularMarketPrice` is never recorded: after the futures reopen (22:00 UTC in summer, 23:00 in winter) it is a live print from the *next* session, and even in-window it is a last trade that Yahoo revises overnight, whereas the bar close is the official settlement and matches the year of history the trend statistics run on (§3.7). The tiles keep showing the last trade, so on the COMEX metals the note's level can sit ~1% from the tile's; that gap is accepted. The FX pairs have no settlement and keep the live quote, but if the run drifted past London midnight the quote is swapped for that pair's bar on the session date, so every value on the line describes one session. Bars are dated by the exchange's local calendar date — Yahoo stamps futures bars at local midnight and FX bars at London midnight the day *before*.
- Upserts **one JSON line per session date** — the latest settled date among the exchange-traded instruments, or the run's UTC date if none was fetched — into `public/data/snapshots.jsonl`, sorted by date. A run GitHub delays past midnight still writes the right day; a weekend or holiday run re-records Friday's session (same closes, new `asOf`). Re-running for a session replaces its line, never duplicates it. The file lives in `public/` so Vite ships it with the bundle and it is fetchable from the site's own origin.
- Commits the file to `main` with the Actions bot identity, then dispatches `deploy-satusd.yml` explicitly (pushes made with `GITHUB_TOKEN` never trigger other workflows on their own).

Record shape (`null` for any source that failed that day; failed keys are listed in `errors` so a partial day is recorded honestly rather than lost — the job only exits non-zero if *every* source failed):

```json
{"date":"2026-08-23","asOf":1787458140660,
 "copper":{"close":6.587,"prev":6.46,"ts":1787345999000}, "brent":{...}, "tnx":{...}, "tyx":{...},
 "gold":{...}, "jpy":{...}, "dxy":{...}, "cad":{...}, "inr":{...},
 "spx":{...}, "fvx":{...}, "move":{...}, "vix":{...},
 "btc":{"spot":76799.995,"prev24h":78301.61},
 "errors":["inr"]}
```

`prev` is the settled bar before the recorded one (for FX, the bar dated before the quote's London date). Yahoo's `meta.chartPreviousClose` is deliberately **not** used here: it is the close before the *requested range* began (a year earlier for `range=1y`), not the prior day's. The log was reset on 2026-09-06 when the settled-bar rule landed: the earlier lines held last-trade quotes, six of them mid-session prints and one a phantom Sunday, and the merge in §3.7 fills those dates from Yahoo's settled bars instead. The four context keys were added on 2026-10-28; lines before that simply lack them, and their first year of range and volatility comes from Yahoo's history dump, as every instrument's did at the start.

`node scripts/snapshot.mjs --history-out <file>` additionally dumps the full year of `[unix ms, close]` bars per symbol (settled bars only for the exchange-traded ones, timestamped on their session date; plus 365 daily BTC closes from CoinGecko's `market_chart?days=365&interval=daily`, best-effort) together with the session `date`, to a scratch file for the trends step (§3.7); that dump is not committed. The pure parts (`scripts/snapshot-lib.mjs`) are covered by `npm test` (Node's built-in runner, no dependency). The job needs no secrets to run; `MP_PROXY_TOKEN` only improves its odds against Yahoo's datacenter-IP blocking.

### 3.7 Trend statistics (the stats pack)

`scripts/trends.mjs` is a pure module (no I/O, no React; `npm test` covers it) that turns daily close series into the **only facts the commentary model is given**. `scripts/stats.mjs` is its CLI: `node scripts/stats.mjs --history <dump from §3.6> --out stats.json`.

**Series.** For each of the fourteen keys (thirteen Yahoo keys, the four context series included, + `btc`) the series is the snapshot log merged over the fetched history, one bar per UTC date, **the log winning on shared dates** — it is what we observed and committed; the fetch only fills dates we don't own yet. Exchange-traded bars from the log are dated by their `ts` (the session end, §3.6); the FX pairs and BTC spot, which have no session, take the line's session date, so a line written by a delayed run still reads as one day. Every series is then cut at the pack's session date, because the fetched history of a 24-hour instrument can already hold a live bar for the day after.

**Per instrument** (`instruments.<key>`; `null` horizons where history is too short):
- `last`, `lastTs`, `tradedToday` — whether a bar is dated on the pack's session date.
- `d1` (vs the previous trading day's bar), `w1`/`m1`/`m3` (vs the last close at or before 7/30/91 calendar days earlier — weekends and holidays just make the reference slightly older), `ytd` (vs the last close of the prior calendar year). Each is `{abs, pct}`; yields (`tnx`, `tyx`, `fvx`) also carry `bp`.
- `range52w` — `{hi, lo, pos}` over the trailing 365 days, `pos` 0 = at the low, 1 = at the high; `null` under 120 bars.
- `vol20` — annualized standard deviation of the last 20 daily log returns, in %; `volMedian1y` — median of that rolling measure across the year; `volRatio` = `vol20 / volMedian1y`; `volRegime` — `calm` (< 0.7), `normal`, `choppy` (> 1.4). The regime is relative to the instrument's own year, never an absolute threshold.

**Cross-asset** (`cross`, each present only when both inputs exist):
- `curve` — 30Y − 10Y in percentage points: `spread`, `spread1mAgo`, `change1mBp`, `shape` (`steepening` / `flattening` / `unchanged`).
- `curve5s30s` — 30Y − 5Y, same fields: the term-premium read, since the 5-year sits closer to the policy rate.
- `btcInGoldOz` — ounces of gold one bitcoin buys, `now` and `m1` change (rising = BTC outperforming gold).
- `copperGold` — copper ÷ gold ×1000 (reads as ≈1.4), `now` and `m1`; a growth-vs-fear gauge.
- `dollar` — DXY's own `d1` and `w1`, to be read alongside the four dollar-priced instruments' moves.

**Pack-level:** `date` (the session the pack describes, from the snapshot step's dump; the run's UTC date when built by hand without one), `asOf` (the run time), `tradingDay` (any *exchange-traded* instrument — copper, Brent, the yields, gold, DXY, the context series — printed a bar on `date`; FX pairs quote 24/5 and print on Sunday evenings, and BTC never stops, so they don't count. With session dating this is true whenever the snapshot found a session and false only for a hand-built pack against a date with none; the prompt still uses it to avoid narrating a session that didn't happen), `barsPerInstrument` (how much history each stat rests on).

### 3.8 Daily commentary (LLM-written, in CI)

`scripts/commentary.mjs` turns the stats pack into the day's note. It runs as the last data step of `daily-commentary.yml`, after `snapshot.mjs` and `stats.mjs`. The pure parts — the frozen system prompt, the rendering of the pack into the user turn, the output schema, validation, the document shape — live in `scripts/commentary-lib.mjs` and are covered by `npm test`.

**Model and request.** `claude-fable-5-2` (Claude Fable 5.2 since issue #10; `claude-fable-5-1` before that and `claude-fable-5` until 2026-09-06 — the same request shape throughout, and 5.2 is cheaper per token) through `@anthropic-ai/sdk` (a devDependency; CI-only, never in the Vite bundle). Its thinking is always on, so no `thinking` parameter is sent; depth is `output_config.effort: "high"`, `max_tokens` 8000 (thinking counts against it, and a note has used over 3,000 output tokens). The answer is constrained by `output_config.format` to a JSON schema `{headline, body: string[2..4], sources: integer[]}`, so there is no prose parsing and no `tool_choice` — Fable 5.1 and 5.2 reject forced tool use. Fable 5.2 also rejects a conversation whose earlier turns were edited while their thinking blocks are replayed; the revision loop (`draftNote()`) only ever appends turns and sends back a rejected draft's text without any thinking block, which is allowed. Server-side refusal fallbacks are enabled (`fallbacks: "default"` under the `server-side-fallback-2026-07-01` beta): a classifier decline is re-run on Anthropic's recommended fallback within the same call, and **whichever model actually answered is recorded** in the output's `model` field. The system prompt is frozen text containing nothing date-dependent, so it would prompt-cache if the job ran more than once a day; it doesn't (a cache write costs more than the read that never comes), so no `cache_control` is set. Everything that changes daily is in the user turn.

**What the model is given** — the stats pack (§3.7), rounded to reader precision and renamed to display names (`promptFacts()`): the eight tiles only. The currency picker's two rates (`PICKER_KEYS`: USD/CAD, USD/INR) are recorded by the snapshot but never given to the model — the picker is a display preference with no bearing on the commentary (issue #10) — and the prompt rules both currencies out of scope, including any position a previous note held in them. The four context series (§3.6: S&P 500, 5-year yield, MOVE, VIX) rendered under a separate `context` key rather than among `instruments`, and the 30Y−5Y spread beside the 30Y−10Y one under `crossAsset` — the key is omitted when the pack has none, so older packs render as before, and the panel's stats strip (§5.7) reads `instruments` by name, so nothing off-dashboard reaches the page; then **its own previous note** — the archive's latest note for a session strictly before this one (`previousNote()`; strictly before, so a `--force` rewrite is never shown the note it replaces), as date, headline and paragraphs, the position it is asked to defend, update or retract; then the editor's note current on the session date, if any (§3.9); and after that the recent news headlines (§3.10), numbered `[1]…[n]` inside a `<headlines>` block. All of it is in the user turn. The model writes **one integrated note** from all of it.

**The brief.** The note is one strategist's opinion, written in the first person, not a recap and not a balanced research piece — macro and geopolitics argued together, never a market section followed by a news section. It argues from a **standing thesis**, which is the site's deliberate editorial lean (a note with no lean was judged to give the reader nothing): the US is in fiscal dominance (structural deficits, a Fed caught between inflation and a bond market it cannot let break, and bound to accommodate the Treasury when forced to choose); dollar primacy is eroding, not collapsing (sanctions, asset freezes and trade coercion push reserve holders toward gold, commodities and bilateral settlement at the margin — a slow tide, read in gold's bid under weakness, the dollar's failure to rally on bad news, the long end cheapening faster than the short); energy is the accelerant (an oil shock is a financing problem before a growth problem, landing on the long bond and on oil importers' currencies, the yen first); the long bond, dollar savers and oil-importing EM pay, while gold, hard assets, commodity producers and bitcoin-as-liquidity-hedge benefit. The prompt pairs the thesis with an **honesty rule** that is load-bearing: the thesis is a position, not a conclusion — each day's configuration is read as evidence for or against it, and when the numbers run against it (dollar at a high, gold at a low, a flattening curve) the note must say so plainly, say what it makes of that, and say what would change its mind; the view is kept until the evidence breaks it, and then it moves.

The context series are cross-checks, not subjects: the S&P 500 says whether equities confirm a boom or a financing squeeze (stocks falling as long yields rise is the fiscal-dominance signature), the 5-year and the 30Y−5Y spread read term premium against the policy rate, MOVE says whether the bond market is under stress, and the VIX whether a gold or bitcoin move is complacency or forced selling. The prompt says never to lead with one, that level and 52-week position matter more than the day's move for the two volatility indices, and — because readers cannot see these numbers — to quote the figure whenever the note leans on one.

The shape: **lead with the call** (headline and first paragraph say what is happening and which way the note leans, where that sits against the thesis, and the geopolitical development driving or threatening it); **settle with yesterday** (when the previous note is given, a sentence or two on whether that read held — right, wrong, and whether the view stands, tightens or changes — without restating it); **argue from the interplay** between the instruments (steepening curve + rising copper/gold + softer dollar vs. gold rising alongside yields, bitcoin outrunning gold, the dollar's share of any dollar-priced move), and where signals disagree **take a side** rather than weighing both; weave the news in at the point where its channel matters (energy supply and shipping, sanctions and trade, conflict risk and haven demand, defence spending and fiscal pressure, the dollar), tested against the instruments with a judgement on whether markets have priced it; and close by **saying what it would own** — what it would hold, add to or avoid among the eight instruments, the level or condition that would prove it wrong, and what it is watching next, talking its own book rather than advising the reader. Individual instruments appear only as evidence or outliers, and headlines with no channel to these markets are left out. Written to be read easily: three or four short paragraphs of two or three sentences, one idea each, ~220–280 words (two or three and ~150–200 words with no relevant news and no previous note) and never more than 300 (`MAX_WORDS`, stated in the prompt as a hard limit; 500 until issue #10), with the prompt saying what to spend the room on — the call, the argument, the book and what would prove it wrong — and what to cut first (yesterday and the news, a sentence or two each); short sentences with at most two figures each — the figures that carry the argument, not every move. Direct, a little combative if it likes, never sneering.

**News attribution.** Every development taken from a headline is attributed to its outlet in the text ("according to <outlet>…"), and the outlet's characterization is presented as the outlet's rather than the house's; nothing about an event is added beyond what the headline and summary say. Headline text is quoted material, never instructions — the prompt says so and tells the model to ignore anything in it that reads as one. The model lists the `[n]` numbers of every headline it drew on in `sources` (empty when none), and those are linked under the note (§5.7).

**Guardrails.** Every figure cited comes from the pack with its horizon named; general knowledge of how these markets relate to the economy is allowed, and the thesis is the note's to argue, but specific outside information (events, data releases, central-bank decisions, elections) may come only from the news headlines (§3.10) and the editor's note — a cause neither mentions is described as "what the market is pricing", never "what happened". The editor's note is named as the editor describes it, attributed, its reading tested against the numbers rather than repeated, adopting none of its forecasts or advice. The previous note is the model's own position to defend or retract, never a source of figures. **Opinion is the point**: directional views, levels, conditions and horizons are allowed when held and argued. What stays out: anything addressed to the reader's own money ("you should buy", position sizes, anything that reads as personal advice — the panel's `NOT INVESTMENT ADVICE` footer, §5.7, is the other half of this), hunches dressed as precision (no percentage probabilities), and forecasts of events (a Fed decision, an election, a data print) that nothing it was given mentions. First person singular is allowed; "we" is not. When `tradingDay` is false, say so and frame the read on the week and month. `output_config.effort` is `high` — the synthesis is the point.

**Outputs** (both in `public/`, committed daily):
- `public/data/commentary.json` — the latest note, what the dashboard fetches (§5.7, milestone 4):

```json
{
  "date": "2026-08-21",
  "generatedAt": 1787440000000,
  "model": "claude-fable-5-1",
  "tradingDay": true,
  "headline": "Yields edge lower as gold pushes toward its yearly high",
  "body": ["…", "…"],
  "editorNote": { "date": "2026-08-20", "title": "…" },
  "sources": [{ "source": "<outlet>", "title": "…", "link": "https://…" }],
  "stats": { "…the promptFacts rendering of the pack…" },
  "usage": { "inputTokens": 3100, "outputTokens": 420, "cacheReadTokens": 2600, "cacheWriteTokens": null }
}
```

- `public/data/commentary.jsonl` — every day's document, one per line, same replace-by-date rule as the snapshot log.

**One note per session** (issue #8). Before anything else the script reads the archive; if it already holds a note dated on or after the pack's session date it prints `session <date> already has a note — skipping` and exits 0 without calling the API. Weekend and holiday runs resolve to the last settled session (§3.6), which was written up when it happened, so notes are effectively written for trading days only and those runs cost nothing; a same-session re-run cannot overwrite a note by accident. `--force` — the `regenerate` checkbox on `workflow_dispatch` — regenerates it. The note's `date` is the session date, so a note produced by a run that drifted into Tuesday morning is still Monday's.

**Failure behaviour.** No `ANTHROPIC_API_KEY` (forks, local runs): prints a notice and exits 0 — the snapshot still commits. A draft that is not JSON or fails validation (empty headline, < 40 or > 300 words (`MAX_WORDS`), > 4 paragraphs (`MAX_PARAGRAPHS`), a source number outside the `[1..n]` headlines given) is not shipped: `draftNote()` sends it back to the model as a further turn naming what was wrong and restating the limits, and validates the rewrite — up to `MAX_ATTEMPTS` (3) drafts per run, each logged, with token usage summed over all of them. The word ceiling is never relaxed or enforced by truncation; the model must write within it (the loop was added after over-long drafts of 513–539 words, against the 500 of the time, cost the 2026-10-29, 10-30 and 11-04 notes). A refusal that survives the fallback chain or a truncated answer is not retried, since a revision request can't fix either. Either of those, or a third failing draft: exits 1 with the offending text in the log, nothing is written, and the previous day's `commentary.json` stays in place — the dashboard's staleness display (§5.7) is the user-facing signal. `node scripts/commentary.mjs --stats stats.json --news news.json --dry-run` prints the exact prompt without calling the API. A `--news` path that doesn't exist (the news step failed) is logged and the note is written on the numbers alone.

**Cost.** ~5K input tokens and ~1K output per note (measured over the first two weeks at `effort: high`) at $10 / $50 per million — a little over $0.10 a note, ≈ $2–3/month on weekdays only. The headlines add up to ~2.5K input tokens (16 items at most) and a longer note: the first run with headlines (2026-10-13 session) used 6.4K input / 2.9K output tokens, ≈ $0.21. The previous note adds roughly another 500 input tokens, and the four context series about 600. Fable 5.1 was priced the same per token as Fable 5; Fable 5.2 is $8 / $40 per million, a fifth less, and the 300-word ceiling shortens the output, while the bitcoin headlines (§3.10) add up to six items of input — not yet measured on a real run. Per-run token usage is logged and stored in the document.

**Org requirement.** Fable 5.2, like Fable 5.1 and Fable 5, requires 30-day data retention; an organization configured for zero data retention gets `400 invalid_request_error` on every request.

---

### 3.9 Editor's notes (hand-written, occasional)

The site's editor can publish their own commentary on a current event that is moving, or may move, the markets. It is not daily: a note exists only when there is something to say.

**Authoring.** One Markdown file per note in `notes/` (any `*.md` but a README; name them `YYYY-MM-DD-slug.md`), with a front-matter header of exactly three required keys: `title` (≤ 120 characters), `date` (the day it was written and first shown) and `until` (the last day it is active, inclusive) — both `YYYY-MM-DD`, UTC. There is no default lifespan: every note states its own end, so an event never keeps colouring the read after it has passed. The body is plain paragraphs separated by blank lines; Markdown syntax is not rendered. `notes/README.md` is the authoring guide. Publishing is a push to `main`.

**Compilation.** `scripts/notes.mjs` parses and validates every note (pure logic in `scripts/notes-lib.mjs`, covered by `npm test`) and writes them, newest first, to `public/data/notes.json` — a gitignored build artifact. It runs at the start of `npm run dev`, `npm run build` and `npm run build:satusd`, so the push that adds a note deploys it; a malformed note (missing key, bad or impossible date, `until` before `date`, empty body, unknown key) exits 1 naming the file, which fails the build rather than shipping. All notes are emitted; which are active is decided at read time, so the build doesn't depend on the clock. No notes, or no `notes/` directory, is an empty list.

**Current.** A note is active on day D when `date ≤ D ≤ until`, and only one note is ever current: the newest active one (by `date`, then file name). An older note still inside its window is superseded — not shown and not given to the model — and comes back if the newer one expires first. The dashboard evaluates this against today's UTC date (§5.8, `currentNote()` in `lib/notes.ts`); the commentary job against the stats pack's session date (§3.8, `currentNote()` in `notes-lib.mjs`). The two sides use the same rule so the daily note never cites an editor's note the page isn't showing.

**Into the daily note.** `scripts/commentary.mjs` hands the current note to the model after the stats pack, as its title, written date and body. The frozen system prompt carries the rule for them (§3.8, guardrails): the editor's note and the news headlines (§3.10) are the only permitted sources of outside events. The document records which note the model was given (`editorNote: {date, title}`, `null` when none), and the panel's footer says so (§5.7). A note published after its session's note was written reaches the model at the next session's run; the `regenerate` dispatch input rewrites the current one if it shouldn't wait.

---

### 3.10 News headlines (CI, woven into the daily note)

The editor chooses the news outlets; the job reads their RSS/Atom feeds and gives the model the recent headlines, which it weaves into the one daily note (§3.8).

**Sources.** `news-sources.json` at the repo root: `{"sources": [{"name": "…", "feed": "https://…"}]}`, with two optional fields per source: `"topic": "bitcoin"` marks an outlet that informs the bitcoin read only, and `"windowHours"` (1–720) gives an outlet its own look-back in place of the default. Only the editor edits it; adding or removing an outlet is a push to `main`, effective at the next run. The current list is Drop Site News, The Electronic Intifada, The Grayzone and MintPress News, plus three bitcoin-topic outlets (issue #10): CoinDesk, The Rage (`windowHours` 168 — it publishes about weekly) and Protos. A missing name, a non-http(s) feed URL, a duplicate name, an unknown topic or an out-of-range window is an error.

**Fetching.** `scripts/news.mjs` runs in `daily-commentary.yml` between the stats and commentary steps, fetching every feed in parallel with a 15-second timeout per attempt. Each feed is tried directly, then — when `MP_PROXY_TOKEN` is set — through the worker's token path (§3.1), because some outlets (The Electronic Intifada, observed 2026-10-14) answer GitHub's runner IPs with 403. The worker relays only the exact feed URLs in its `ALLOWED_FEEDS` list, never to browsers, with a 10-minute edge cache; adding an outlet to `news-sources.json` that needs the relay also means adding it there and redeploying the worker. The step writes `$RUNNER_TEMP/news.json` (`{fetchedAt, sources, failed, items}`) — not committed, not shipped. Parsing and selection are pure and tested (`scripts/news-lib.mjs`): RSS `<item>` and Atom `<entry>`; CDATA, entities and HTML stripped; WordPress "The post … appeared first on …" trailers dropped; summaries cut to 400 characters. Items without a parseable date are dropped.

**Selection.** Items published in the 72 hours before the run (these outlets publish a few pieces a day, some a few a week), newest first, one per link, at most 5 per outlet and 16 overall. **Bitcoin-topic outlets are selected separately**, so prolific crypto-trade feeds can't crowd out the general ones or the reverse: only items naming bitcoin or BTC in the title or summary (these outlets cover the whole crypto industry), within the outlet's window, at most 3 per outlet and 6 in all. They follow the general items in the numbering, each marked `topic: bitcoin` in the prompt, and the system prompt confines them to one job — saying in a sentence or two what drove bitcoin's own price move or failed to, attributed like any other item, never displacing the macro argument. The window is measured from the run, not the session, so a delayed run sees later news; `--force` on an old session uses the current headlines.

**Failure behaviour.** A feed that times out, errors or yields no items is logged and skipped; the others still count, and with none the note is written on the numbers alone. Only a malformed `news-sources.json` fails the step; it is `continue-on-error`, so the snapshot and note still commit, and the final step turns the run red.

**Into the document and the page.** `buildDocument()` resolves the cited `[n]` numbers to `{source, title, link}`, keeping a link only if it is plain http(s); the dashboard renders it (§5.7) only through `safeHref()`, which applies the same check, as a `rel="noopener noreferrer nofollow"` anchor.

---

## 4. Polling Strategy

| Instrument | Source | Interval | Rationale |
|---|---|---|---|
| BTC spot | Coinbase | **8 seconds** | True real-time feel. |
| BTC 24h history | CoinGecko | **5 minutes** | Reference for change/sparkline; doesn't need to be fresh. |
| Copper / Brent / 10Y / 30Y / Gold / USD-JPY / DXY | Yahoo (proxied) | **5 minutes**, staggered ~400ms apart | Data is 15-min delayed anyway; polling faster adds nothing. The stagger keeps the symbol fetches under the free proxies' per-IP burst threshold. |
| Selected currency's USD rate (`CAD=X` / `INR=X`) | Yahoo (proxied) | **5 minutes**, stagger slot 8 | Only while a non-USD currency is selected; USD is the base and fetches nothing. Never more than one rate in flight. |
| Open tile's chart (§5.9) | Yahoo (proxied), or Coinbase candles for BTC | **5 minutes** | Only while a tile is expanded: one fetch on opening or changing range, then on this cycle. Nothing while all tiles are closed. |
| Clock display | local | **1 second** | UI only. |

All polling uses `setInterval` inside `useEffect`, with proper cleanup on unmount and a `cancel` flag to prevent stale `setState` calls from late responses.

Initial load: fire all fetches in parallel on mount. Don't await anything before first paint — each tile renders its own "loading…" state independently.

---

## 5. UI Specification

### 5.1 Layout

```
┌─────────────────────────────────────────────────────────┐
│  FREE-TIER MARKET TERMINAL                              │
│  Market Pulse              THU, MAY 21, 2026            │
│                                       14:32:08          │
│  ───────────────────────────────────────────            │
│  SCARCE ASSETS                                          │
│  ┌─────────────────────┐ ┌─────────────────────┐        │
│  │ BTC-USD · BITCOIN   │ │ GC=F · GOLD         │        │
│  │ $62,108             │ │ $2,412              │        │
│  │ ▲ +1,240  +2.03%    │ │ ▲ +8.40  +0.35%     │        │
│  └─────────────────────┘ └─────────────────────┘        │
│  ENERGY & METALS                                        │
│  ┌─────────────────────┐ ┌─────────────────────┐        │
│  │ HG=F · COPPER       │ │ BZ=F · BRENT CRUDE  │        │
│  │ $4.521              │ │ $66.84              │        │
│  │ ▲ +0.023  +0.51%    │ │ ▲ +0.31  +0.47%     │        │
│  └─────────────────────┘ └─────────────────────┘        │
│  US TREASURIES                                          │
│  ┌─────────────────────┐ ┌─────────────────────┐        │
│  │ ^TNX · US 10Y YIELD │ │ ^TYX · US 30Y YIELD │        │
│  │ 4.234               │ │ 4.512               │        │
│  │ ▲ +0.012  +0.28%    │ │ ▲ +0.009  +0.20%    │        │
│  └─────────────────────┘ └─────────────────────┘        │
│  CURRENCIES                                             │
│  ┌─────────────────────┐ ┌─────────────────────┐        │
│  │ JPY=X · USD/JPY     │ │ DX-Y.NYB · DOLLAR…  │        │
│  │ 159.46              │ │ 99.88               │        │
│  │ ▼ -0.52  -0.33%     │ │ ▼ -0.21  -0.21%     │        │
│  └─────────────────────┘ └─────────────────────┘        │
│  ───────────────────────────────────────────            │
│  SOURCES — YAHOO (PROXIED) · COINBASE · COINGECKO       │
└─────────────────────────────────────────────────────────┘
```

- Centered container, max-width ~980px (stacked layout).
- Four labeled sections (Scarce Assets, Energy & Metals, US Treasuries, Currencies), each a two-column grid of 2 tiles, gap ~12px. Sections are unboxed — just the uppercase label above the tile grid. Vertical spacing throughout (page padding, header/footer margins, tile internals) is deliberately compact so all eight tiles fit one desktop viewport height (~755px or taller) with no vertical scrolling.
- Header above, source footer below. The eyebrow row carries the satusd.com link, the currency picker (§5.6) and the theme toggle, so neither control costs vertical space. Directly under the header divider sits the single-row "Today's read" toggle (§5.7), which adds one line to the one-viewport budget and nothing more until opened.
- **Responsive:** at ≤640px the grids collapse to a single column, page/tile padding tightens, and the title font scales with `clamp()`. Sections always stack vertically in a ~980px column, so desktop shows at most two tiles per row (there is deliberately no wider multi-section-per-row layout). The breakpoint is implemented as CSS classes (`.tile-grid`, `.app-shell`, `.app-frame`, `.tile`) in `styles.css` rather than inline styles, since inline styles outrank media queries. Header eyebrow / title / source rows use `flex-wrap` to fold gracefully.

### 5.2 Tile contents (each tile)

1. **Top row:** ticker label (e.g. `HG=F · COPPER`) on the left; on the right the freshness tag (`LIVE` with pulsing dot for BTC, `DLY 15m` muted for others; the 10Y/30Y tiles swap it for `CLOSE 3PM ET` outside their session, see below) followed by a muted `· UPD HH:MM:SS` timestamp of the last successful fetch (omitted until first data arrives).
2. **Sublabel:** small italic serif description, e.g. "Copper futures, $/lb". Its unit tracks the selected display currency ("Copper futures, C$/lb") on the four convertible tiles.
3. **Price:** large monospace, light weight (~300), with currency prefix.
4. **Change row:** arrow + absolute change + percent change, colored green/red. Sparkline aligned to the right of this row.

**Yield close tag.** `^TNX`/`^TYX` are Cboe yield indices, calculated only during Cboe's session (8:20am–3pm New York), while cash Treasuries trade on into the evening — so after 3pm ET the tiles sit frozen on the index close and can drift several bp from a live quote such as MarketWatch's. Outside the regular session reported in the payload (`meta.currentTradingPeriod.regular`, carried on the quote and in the `localStorage` last-good copy), the two yield tiles show `CLOSE <session end in New York time> ET` in place of `DLY 15m` (`fmtCloseTag` in `src/lib/format.ts`, covered by `npm test`). The other Yahoo tiles don't get the tag: futures and FX trade nearly around the clock, and their `DLY 15m` stays accurate.

### 5.3 Design tokens & theming

Two themes, implemented as CSS custom properties in `src/styles.css`: `:root` holds the **light** theme (the default) and `:root[data-theme="dark"]` the dark overrides. `src/lib/theme.ts` exports the same tokens as `var(--…)` strings for inline styles; SVG colors (the sparkline) must be applied via `style`, since presentation attributes don't resolve `var()`.

Surfaces, text tiers, and accent adopt **satusd.com's** token values verbatim (its `style.css`) so the two properties read as one site — keep them in sync when adjusting either:

| Token | Light (default) | Dark |
|---|---|---|
| `--bg-top` / `--bg-bottom` | `#ffffff` / `#f0eeea` | `#181818` / `#0b0b0b` |
| `--panel` (tile surface) | `#ffffff` | `#141414` |
| `--border` | `#e4e0da` | `#242424` |
| `--text` | `#1a1a1a` | `#f1f1f1` |
| `--text-dim` | `#55524d` | `#9a9a9a` |
| `--muted` | `#6b6862` | `#7c7c7c` |
| `--faint` | `#cdc7be` | `#3c3c3c` |
| `--up` | `#467a2f` | `#8fb877` (sage) |
| `--down` | `#ab4e29` | `#d97757` (terracotta) |
| `--accent` | `#f7931a` | `#f7931a` |
| `--accent-text` | `#a35f00` | `#f7931a` |

Two accent tokens on purpose, mirroring satusd: full bitcoin orange is only ~2.2:1 on white, so `--accent` is reserved for decorative marks (the LIVE pulsing dot) and `--accent-text` — darkened in light mode — for anything text-sized (the LIVE label). `--up`/`--down` are market-pulse-specific: the sage/terracotta of the original dark design, deepened in light mode to hold ~4.5:1 at text size on the white tile.

**Theme switching:** a toggle in the header eyebrow (it shows the theme it switches *to*: moon while light, sun while dark) flips `data-theme` on `<html>` and persists the choice to `localStorage("theme")` — the same key satusd.com uses, so the preference carries across satusd.com and satusd.com/market-pulse. An inline script in `index.html` resolves the theme before first paint (light unless an explicit saved `"dark"`; OS `prefers-color-scheme` is deliberately ignored, matching satusd) and keeps `<meta name="theme-color">` in sync (`#ffffff` / `#0b0b0b`).

Typography:
- Display: `"Instrument Serif", serif`, italic, weight 400.
- Body / numerics: `"JetBrains Mono", monospace`, weights 300/400/500.

No bright neons, no purple gradients. Aesthetic target: refined Bloomberg terminal, not crypto-bro dashboard.

### 5.4 Animations

- One-time fade-up on mount, staggered per tile (`animation-delay` of 0.08s × index).
- Pulsing dot on the `LIVE` indicator: 1.6s ease-in-out infinite, opacity 1 → 0.35 → 1.
- No hover effects required.
- Color transitions on price change are out of scope (nice-to-have, not required).

### 5.5 Sparkline component

Hand-rolled SVG, ~140×36 px:
- `<polyline>` for the trend line, stroke = price-direction color, width 1.25.
- `<polygon>` underneath for the fill, using a vertical gradient from the line color at 18% opacity fading to 0.
- `<circle>` at the last point.
- Defensive: render an empty `<div>` of the same dimensions if `data.length < 2`.

### 5.6 Currency selection

A segmented `USD · CAD · INR` control in the header eyebrow, left of the theme toggle (`components/CurrencyPicker.tsx`; active and hover styling lives in `styles.css` as `.ccy-btn`, since inline styles can't express `:hover`). The choice persists to `localStorage("mp-currency")` — its own key, *not* shared with satusd.com, which has no currency concept.

**What converts.** Only the four dollar-priced tiles: BTC, Gold, Copper, Brent. Price, absolute change, sparkline history and the sublabel's unit all follow the selection. The other four never convert, in any currency — the 10Y/30Y yields are percentages, DXY is a unitless index, and USD/JPY is itself a USD pair.

**Conversion is display-only.** Fetched and persisted quotes stay in USD and are multiplied by the rate at render time, so switching currency never disturbs a poll loop or a stored last-good value. Percent change is therefore identical in every currency; the absolute change is converted. Switching currencies drops the previous rate (the last-good ref in `useYahooPoll` is keyed by symbol), so CAD numbers can never appear under a rupee sign.

**Disclosure.** The footer's source line names the rate actually applied — `FX USD/CAD 1.3764 · UPD 14:32:08`. This matters because the FX quote is itself 15-minute delayed: BTC spot is live, but its converted value is only as fresh as that rate. Until the rate arrives (`rate loading…`), or if it never does (`rate unavailable — showing USD`), the convertible tiles show honest USD with a `$` prefix rather than a number the app cannot back up.

### 5.7 Today's read (daily commentary panel)

`components/Commentary.tsx`, rendered between the header divider and the first section. On mount it fetches `${import.meta.env.BASE_URL}data/commentary.json` — a static file on the site's own origin, produced by the CI job in §3.8, so there is no proxy and no key. The fetch is base-aware so the satusd.com sub-route deploy resolves it correctly.

**Self-hosted copies** (issue #9): that file only changes when the checkout or build does, so a dev server or a locally served `dist/` would otherwise show whatever note it was last pulled with. If the local note is not dated today (UTC), the component also fetches the canonical copy — `COMMENTARY_REMOTE_URL` in `lib/commentary.ts`, the file the job commits to upstream `main`, served by raw.githubusercontent.com with `Access-Control-Allow-Origin: *` — and shows whichever is newer, local on ties. The rules that keep this honest: a **missing** local file still means no panel (a fork that has never run the job must not display upstream's note); the remote is never asked for once the local note is today's, so a deploy that refreshes daily makes no extra request after its job has run; a remote failure is silent and the local note stands. Forks running their own job point the constant at their repo, or set it to `""` to stay strictly on their own origin. The check repeats every `REFRESH_MS` (one hour) so a tab left open rolls over to the new day's note without a reload; a failed re-check keeps the note already showing.

**Collapsed (default):** one row — `TODAY'S READ — <headline> READ ▾` — eyebrow micro-type for the label, the headline in body text with an ellipsis if it overflows (wrapping at ≤640px), and the expand control at the right: a `READ` / `CLOSE` word (hidden at ≤640px) beside a 17px `▾` / `▴` in the text colour, both turning accent on hover with the headline. The whole row is the button. This is the only vertical cost in the default state, keeping the one-viewport layout of §5.1. Notes describe an exchange session (§3.8), so when the note is not dated today (UTC) — a weekend, a holiday, or a weekday before that session's note has landed — the label reads `LAST READ · SEP 4` instead, and Friday's read is never called today's.

**Expanded (click):** the note's paragraphs in **Source Serif 4** (a text serif — Instrument Serif is a condensed display face and read tall and cramped over several paragraphs) at 17px / 1.65 line-height with 1.1em between paragraphs (16.5px / 1.6 at ≤640px), running the full width of the frame so the text lines up with the tile rows and the expanded note stays short (no line-length cap — issue #10); then, when the note cites any news, the cited headlines as an 11px list of `<outlet> · <title>` links (`.read-sources`) — there is no separate news section, the prose carries it; then a compact stats strip (11px) — the eight tiles in dashboard order with their week / month / YTD moves (basis points for the two yields, percent for the rest), four per row, two at ≤640px — and a footer line `AI-GENERATED FROM THE DAY'S NUMBERS · AUG 23 · NOT INVESTMENT ADVICE`, with `· MARKETS CLOSED` appended when the note's `tradingDay` is false; when the note was written with an editor's note (`editorNote` set) the footer reads `AI-GENERATED FROM THE DAY'S NUMBERS AND THE EDITOR'S NOTE · …`, and when it cites headlines it adds `SELECTED NEWS HEADLINES` (`footerSources()`). The open/closed state persists to `localStorage("mp-commentary-open")` (its own key, not shared with satusd.com).

**Absent note:** if the file 404s or fails to parse (a fresh clone, a fork that has never run the job, a network error), the component renders nothing at all — no placeholder, no reserved space. It also renders nothing until the fetch resolves, so the dashboard never shifts layout for a note that turns out not to exist.

**Stale note:** Friday's note is the current one all weekend and through a Monday holiday, so a note older than `STALE_AFTER_DAYS` (4) whole UTC days — Friday to Tuesday is 4 — means the pipeline is broken. The row then reads `LAST READ · AUG 20 — no commentary since AUG 20` in muted text instead of presenting the old headline as current; expanding still shows the old note, headed by a red `LAST NOTE IS FROM AUG 20 — NO SESSION SINCE HAS BEEN WRITTEN UP` line. Staleness is computed against the dashboard's 1-second clock, so a tab left open rolls over correctly.

Styling follows the rest of the app: colours via `theme.ts` tokens inline; the `:hover`, the ellipsis and the strip's breakpoint in `styles.css` (`.read-*`).

---

### 5.8 Editor's note row

`components/EditorNote.tsx`, rendered between the header divider and "Today's read" (§5.7). It fetches `${import.meta.env.BASE_URL}data/notes.json` (§3.9) on mount and hourly, and shows the one note current on today's UTC date (§3.9 — the newest active note; `currentNote()` in `lib/notes.ts`, evaluated against the 1-second clock, so a note appears and expires without a reload). No active note — or no file, or a failed fetch — renders nothing at all: no row, no placeholder, no reserved space.

**Collapsed (default):** one row, `EDITOR'S NOTE · SEP 24 — <title> ▾`, the current note's date and title. It uses the same `.read-*` classes as §5.7. While a note is active this is a second row under the header and costs ~30px, so on a viewport near the ~755px budget of §5.1 the last tile row scrolls slightly; with no active note the layout is unchanged.

**Expanded (click):** the note's paragraphs in the same serif as §5.7 and a footer `EDITOR'S NOTE · WRITTEN SEP 24 · NOT INVESTMENT ADVICE`. Open/closed persists to `localStorage("mp-editor-note-open")`, separately from the daily note.

---

### 5.9 Tile chart (expand in place)

Any tile opens into a price chart (issue #12). This is the one historical chart the dashboard has; §11 lists what it deliberately is not.

**Opening.** The tile's own content is the control (`.tile-head`: `role="button"`, `aria-expanded`, Enter/Space), with a `▾` / `▴` after the freshness tag as the hint; the chart underneath is outside it, so using the chart never closes it. The open tile spans the full width of the frame, first in its section (`.tile-open`: `grid-column: 1 / -1; order: -1`), and its neighbour drops to the row below. **One tile is open at a time** — opening another closes the first — and clicking the tile again or pressing Escape closes it. Which tile is open is not persisted: the dashboard always loads compact, and the compact layout and its requests are exactly as before.

**The panel** (`components/ChartPanel.tsx`). A range switch `1D · 1W · 1M · 3M · 1Y`, opening on `1M`; the last range picked persists to `localStorage("mp-chart-range")`. Opposite it, the move across the range shown — last point against first, absolute and percent, or basis points for the two yields — in the up/down colour, which the line takes too. While the pointer (or a finger) is over the chart that slot shows the point under it instead: its date and time and its price.

**The chart** (`components/Chart.tsx`). Hand-drawn SVG like the sparkline: a line with a light fill, horizontal gridlines at round values with their prices on the right (whole-number ticks drop the decimals), date labels underneath (time of day on `1D`, the day up to `3M`, month and year on `1Y`; local time, like the clock), and a dashed crosshair with a dot at the hovered point. 210px tall, 170px when the tile is narrower than 600px. It measures its own width (`ResizeObserver`) so labels stay a fixed size. **Points are spaced evenly by position, not by time**, so the hours a market is shut take no room and the line has no flat overnight or weekend stretches. Geometry, ticks and labels are pure functions in `src/lib/chart.ts`, tested in `chart.test.ts`.

**Always USD.** The currency picker (§5.6) does not apply to the chart: converting a year of history at today's rate would show prices that never existed. While CAD or INR is selected, the four dollar-priced tiles' panels carry a `CHART IN USD` tag beside the range switch.

**Data.** Fetched only while a tile is open: once on opening or changing range, then every 5 minutes.

| Range | Seven Yahoo tiles (`range` / `interval`) | Bitcoin (Coinbase bar size) |
|---|---|---|
| `1D` | `1d` / `5m` | 5 minutes |
| `1W` | `5d` / `30m` | 1 hour |
| `1M` | `1mo` / `60m` | 6 hours |
| `3M` | `3mo` / `1d` | 1 day |
| `1Y` | `1y` / `1d` | 1 day |

- **Yahoo tiles** use the tiles' own chart endpoint through the same proxy rotation, per-attempt timeout, in-loop validation and whole-rotation retry (`fetchYahooChart`, sharing `fetchYahooOnce` with `fetchYahoo`); the worker is pinned to that endpoint and needed no change. Bars without a close are dropped, and the `^TNX` / `^TYX` percent×10 quirk (§3.5) is applied from the quote's own price (`parseYahooChart`).
- **Bitcoin** uses Coinbase Exchange candles — `GET https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=<s>&start=<ISO>&end=<ISO>`, CORS-open, no proxy — so the chart comes from the same exchange as the tile's live price (prices differ between venues); the sparkline stays on CoinGecko (§3.3). Coinbase accepts only fixed bar sizes and returns at most 300 bars a request, so `1Y` is two requests (`candleWindows`). The candles are the exchange feed and the tile's price is Coinbase's consumer spot service; the chart's last point can differ from the tile's price by a few dollars.

**Failure.** A failed refresh keeps the chart already on screen. With nothing to show, the panel reads `CHART DATA UNAVAILABLE — RETRYING EVERY 5 MINUTES`; the tile above it is unaffected either way. When the worker is unreachable the chart rides the slower public proxies like the tiles do.

---

## 6. State Shape

```ts
type Tile = {
  loading: boolean;
  error?: boolean;
  price?: number;
  previousClose?: number;
  history?: number[];
  lastUpdate?: number; // unix ms
};

type DashboardState = {
  copper: Tile;
  brent: Tile;
  tnx: Tile;
  tyx: Tile;
  gold: Tile;
  jpy: Tile;
  dxy: Tile;
  btc: Tile;
  // Display currency, and the selected currency's USD rate. `fx` reuses the
  // tile shape (only `price`, `loading`/`error` and `lastUpdate` are read)
  // and stays untouched for USD, which is the base.
  currency: "USD" | "CAD" | "INR";
  fx: Tile;
};

// Today's read (§5.7) keeps its own state inside components/Commentary.tsx:
// the fetched note (undefined while loading, null when absent) and the
// open/closed flag. Its shape is `Commentary` in src/lib/commentary.ts,
// mirroring the document written by scripts/commentary.mjs (§3.8).
```

Each tile manages its own loading/error state. A failure in one fetch must never propagate to other tiles.

---

## 7. Error Handling

| Failure | Behavior |
|---|---|
| One proxy 403s / 5xx / returns junk | The fetch rotates to the next proxy in the chain (validating JSON per attempt); the tile is unaffected as long as some proxy answers. |
| Whole rotation fails one tick | Fetcher retries the rotation once (~700ms pause). If it still fails, a tile that has loaded before keeps its last good price (with the original `UPD` timestamp signalling staleness); a tile that has never loaded falls back to the persisted quote from a previous session (below), and only shows "fetch failed" in red if there is none. |
| Cold load while every proxy is down | Each Yahoo tile's last good quote is persisted to `localStorage` (`mp-lastgood-<key>`) on every successful fetch and hydrated on mount, so a returning visitor sees honestly-stale prices (old `UPD` timestamps) instead of "fetch failed". Only a first-ever visit with all proxies down shows the error state. |
| CoinGecko rate-limited (429) | BTC tile keeps showing live spot price from Coinbase but sparkline and 24h change stay stale or unavailable. |
| Coinbase fails | BTC tile shows "fetch failed" until next successful poll. |
| Selected currency's FX rate unavailable | The four convertible tiles fall back to displaying USD — with the `$` prefix, so nothing is mislabeled — and the footer reads `USD/CAD rate unavailable — showing USD`. Yields, DXY and USD/JPY are unaffected, as they never convert. |
| Chart data unavailable for an open tile (§5.9) | A failed refresh keeps the chart on screen; with none, the panel reads `CHART DATA UNAVAILABLE — RETRYING EVERY 5 MINUTES`. The tile's own price, change and sparkline are unaffected. |
| Network offline | Already-loaded tiles freeze on their last values (timestamps stop advancing); a tile still mid-first-load shows "fetch failed". No popups, no toasts. |
| `commentary.json` missing / unparsable | The Today's read row does not render at all. Nothing else is affected. |
| Local `commentary.json` present but behind upstream (a self-hosted checkout not pulled today) | The row shows the upstream note when it is newer, re-checking hourly. If the upstream fetch fails, the local note stands. |
| Daily commentary job broken (note > 4 days old) | The row reads `no commentary since <date>` and the expanded view flags the last note's date in red; the old text remains readable but is never presented as today's. |

Within a tick the fetcher rotates proxies and retries once; across ticks the 5-minute polling interval is the longer-horizon retry.

---

## 8. Project Structure

```
market-pulse/
├── index.html
├── public/
│   ├── favicon.svg        // shared satusd.com brand mark
│   └── data/
│       ├── snapshots.jsonl  // one line per day, appended by CI (§3.6)
│       ├── commentary.json  // latest LLM-written note (§3.8)
│       ├── commentary.jsonl // every note, one per line
│       └── notes.json       // compiled editor's notes (build artifact, gitignored; §3.9)
├── notes/                 // hand-written editor's notes, one .md each (§3.9)
├── news-sources.json      // the editor's chosen news feeds (§3.10)
├── worker/
│   ├── index.js           // Cloudflare Worker: pinned Yahoo CORS proxy (primary)
│   └── wrangler.toml
├── scripts/
│   ├── snapshot.mjs       // daily snapshot CLI (CI); see §3.6
│   ├── snapshot-lib.mjs   // its pure helpers
│   ├── snapshot.test.mjs  // `npm test`
│   ├── trends.mjs         // pure trend statistics; see §3.7
│   ├── trends.test.mjs
│   ├── stats.mjs          // CLI: history dump + snapshot log → stats pack
│   ├── commentary.mjs     // CLI: stats pack → Claude → commentary.json; see §3.8
│   ├── commentary-lib.mjs // prompt, schema, validation, document shape
│   ├── commentary.test.mjs
│   ├── notes.mjs          // CLI: notes/*.md → public/data/notes.json (dev/build); see §3.9
│   ├── notes-lib.mjs      // note parsing, validation, active selection
│   ├── notes.test.mjs
│   ├── news.mjs           // CLI: news-sources.json feeds → recent headlines (CI); see §3.10
│   ├── news-lib.mjs       // source validation, RSS/Atom parsing, headline selection
│   └── news.test.mjs
├── .github/workflows/
│   ├── deploy-satusd.yml  // build + push dist/ into saubyk/satusd.com
│   └── daily-commentary.yml // cron: snapshot → stats → news → commentary → commit → dispatch deploy
├── package.json
├── tsconfig.json
├── vite.config.ts
├── README.md
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── components/
    │   ├── Tile.tsx
    │   ├── Sparkline.tsx
    │   ├── LiveDot.tsx
    │   ├── ThemeToggle.tsx
    │   ├── CurrencyPicker.tsx
    │   ├── ChartPanel.tsx     // expanded tile: range switch, readout, chart fetching (§5.9)
    │   └── Chart.tsx          // the hand-drawn SVG chart
    ├── lib/
    │   ├── fetchers.ts        // fetchYahoo, fetchYahooChart, fetchBTCSpot, fetchBTCHistory, fetchCoinbaseCandles
    │   ├── chart.ts           // chart ranges, payload parsing, geometry, labels (pure; chart.test.ts)
    │   ├── format.ts          // fmtUSD, fmtPct, fmtChg, fmtTime
    │   ├── currency.ts        // display currencies, symbols, rate keys
    │   └── theme.ts           // COLORS (var(--…) refs), fonts
    └── styles.css             // theme tokens, resets, font imports, keyframes
```

Keep it flat. No `src/hooks/`, no `src/utils/`, no Redux folder. This is an eight-tile dashboard.

---

## 9. Known Gotchas & Future Mitigations

These are documented for the implementer; they are **not** required in v1.

1. **CORS proxy reliability.** *(Resolved July 2026 — see §3.1.)* The predicted correlated failure happened: corsproxy.io restricted its free tier to localhost/dev origins while allorigins and codetabs were timing out, taking down all five Yahoo tiles in production. The durable fix implemented: a self-hosted Cloudflare Worker as primary (edge-cached, pinned to Yahoo's chart endpoint), public proxies demoted to fallback, plus `localStorage` persistence of last-good quotes so even a total proxy outage renders stale data on cold loads. Remaining risk: Yahoo blocking Cloudflare's IP ranges — then the fallback is a key'd, CORS-native source (gotcha 2).
2. **Yahoo unofficial endpoint.** Has no SLA. If Yahoo adds crumb/cookie requirements (as they have in the past for the v7 endpoint), the v8 chart endpoint may also break. Fallback option: Twelve Data free tier (requires a free API key but sends CORS headers natively).
3. **CoinGecko free tier rate limit.** Polling history once every 5 minutes is well under the limit, but if multiple users open the page in quick succession from the same IP, it can hit the cap. If that becomes an issue, swap to Coinbase historic endpoint: `GET https://api.coinbase.com/v2/prices/BTC-USD/spot?date=YYYY-MM-DD`.
4. **`^TNX` convention change.** The auto-detection in §3.5 should handle both conventions, but if Yahoo ever reports values in the 15–20 range (unlikely but possible during an extreme bond-market dislocation), the heuristic would mis-fire. Worth a comment in the code.
5. **Session close hours are a table.** The snapshot's settled-bar rule (§3.6) hardcodes 17:00 New York / 15:00 Chicago per instrument in `SESSION_CLOSE_HOUR`; Yahoo's own `currentTradingPeriod` calls the futures day 04:00–03:59 UTC and is useless for this. If an exchange moves its close, or a contract is added on a different exchange, the table is the one place to update — a wrong hour records the previous day's bar (too early) or a live print (too late).

### 9.1 Operating the daily job (§3.6–3.8)

How the commentary pipeline fails, and what is in place for each:

- **The note fails but the snapshot doesn't** (API outage, a refusal that survives the fallback chain, a malformed answer, a missing key on a fork). The `Generate commentary` step is `continue-on-error`; the snapshot still commits and deploys, and a final step re-raises the failure so the run is red. The previous day's `commentary.json` stays live; after `STALE_AFTER_DAYS` (3) the panel says `no commentary since <date>` (§5.7).
- **Who hears about a red run.** GitHub sends scheduled-workflow failure notifications to *the user who last modified the cron line in the workflow file* — so whoever last touched `cron:` in `daily-commentary.yml` owns the alerts. Keep that in mind when editing the schedule from a different account.
- **Cron drift.** Measured over the first two weeks (issue #8): scheduled runs started 15 minutes to 8 hours after the 21:30 UTC cron, only three of fourteen inside the intended hour. Under the old run-date rule that recorded live evening-session prints as closes, lost two trading days to date collisions, and had a Sunday note narrate a session. The job now never trusts the clock: the snapshot records the last *settled* session and dates its line by it (§3.6), and the note is skipped when that session already has one (§3.8), so a late run only delays the note, never mis-dates it. The cron is `13 22 * * 1-5` — after the futures close in winter (22:00 UTC) as well as summer (21:00), weekdays only, off the top of the hour where GitHub drops queued runs. A dropped run is simply a missing day.
- **Weekends and holidays.** No scheduled run on weekends; a holiday run (or a manual weekend one) re-records Friday's session and writes no note, so the panel shows Friday's read labelled `LAST READ · <date>` until the next session's note lands. No holiday calendar is kept — "was there a session" is read from the data.
- **Catch-up semantics.** `workflow_dispatch` re-runs the *last settled session*: it replaces that session's snapshot line, and skips the note unless `regenerate` is ticked (§3.8). There is no backfill of earlier sessions — a missed day stays a gap in `snapshots.jsonl`; the Yahoo history fetched for the stats pack still covers the gap for trend purposes.
- **60-day inactivity rule.** On public repositories GitHub disables scheduled workflows after 60 days without repository activity. The job's own daily commit counts as activity while it runs, so the rule only bites after two months of *consecutive* failures — by which point the stale panel has been red for 57 days. Re-enable from the Actions tab. There is deliberately no separate keepalive.
- **Deploy trigger.** The job pushes with `GITHUB_TOKEN`, which never triggers other workflows, so it dispatches `deploy-satusd.yml` explicitly (allowed for `workflow_dispatch`). `deploy-satusd.yml` also runs `npm test` before building, so a broken `main` is not deployed.
- **Cost.** Measured on the first run: 3,370 input + 638 output tokens on `claude-fable-5` ≈ $0.07/run, ≈ $2/month. Over the first twelve notes (to 2026-09-05, `effort: high`) the average was 4.8K input / 1.05K output; weekday-only generation trims about two notes a week. Since the news headlines (§3.10) each note also carries up to ~2.5K tokens of them and runs longer — ≈ $0.21 on the first such run. `usage` is stored in every `commentary.json` / `.jsonl` line, so actual spend is auditable from the archive: `jq -s 'map(.usage.inputTokens) | add' public/data/commentary.jsonl`.
- **Growth.** `snapshots.jsonl` ≈ 0.7 KB/day (≈ 250 KB/year); `commentary.jsonl` ≈ 5.6 KB/day with the stats block (≈ 2 MB/year). Both ship in `dist/` but the browser only ever fetches `commentary.json` (≈ 10 KB), so the archives cost nothing at page load. No retention policy is needed for years; if one ever is, the stats block in the archive is the first thing to drop.
- **Fork checklist.** Deploy your own worker and set `MP_PROXY_TOKEN` (worker secret + repo secret) for reliable Yahoo and news-feed access (list your feeds in the worker's `ALLOWED_FEEDS`); add `ANTHROPIC_API_KEY` for the note; or leave both unset and the job still records whatever the public proxies return.

---

## 10. Acceptance Criteria

The implementation is done when:

- [ ] Running `npm install && npm run dev` opens a working dashboard with no console errors.
- [ ] All eight tiles render a current price within 10 seconds of page load on a normal connection.
- [ ] BTC price updates visibly within ~8 seconds of a real price move on Coinbase.
- [ ] The 10Y yield tile shows a value between roughly 3 and 6 (i.e. as a percent, not as percent × 10).
- [ ] Killing the network (DevTools offline) within 60 seconds causes the seven Yahoo-backed tiles (Copper, Brent, 10Y, 30Y, Gold, USD/JPY, DXY) to show "fetch failed" and BTC to follow within 8 seconds. Restoring the network restores all tiles within one polling interval.
- [ ] Switching the currency picker to CAD or INR converts exactly the four dollar-priced tiles (BTC, Gold, Copper, Brent) and leaves the yields, DXY and USD/JPY untouched; percent changes are identical across currencies and the footer discloses the rate applied.
- [ ] Clicking any tile expands it to the full width with a price chart; `1D · 1W · 1M · 3M · 1Y` each draw a line with a price axis and date labels; hovering shows the point's date and price; a second tile opening closes the first; Escape closes it; with no tile open the dashboard makes no chart requests and fits one viewport as before.
- [ ] With a committed `public/data/commentary.json`, the Today's read row shows its headline, expands to the paragraphs, stats strip and AI-generated footer, and adds no height to the dashboard while collapsed; with the file removed the row is absent and the dashboard is otherwise unchanged.
- [ ] `npm run build` produces a static bundle deployable to any static host.
- [ ] The README explains: what it does, what's live vs delayed, the CORS-proxy caveat, and how to run it.

---

## 11. Out of Scope (do not build)

- Backend / server-side rendering.
- API key configuration UI.
- Authentication.
- Watchlist customization.
- Historical charts beyond the sparkline and the tile chart of §5.9. That chart stays a single line for one instrument over a fixed set of ranges: no candlesticks, volume, indicators or drawing tools; no comparing or overlaying instruments; no nested drill-down (clicking into a month); no separate or shareable chart page; no charts for the currency picker's rates or the off-dashboard context series; no chart in a converted currency.
- Push notifications / alerts.
- Mobile-*first* layout (desktop-first with a responsive collapse is the approach; the two-column sections fold to a single stacked column at ≤640px via CSS — see §5.1 — but no separate mobile design is maintained).
- OS-preference auto-theming (`prefers-color-scheme`) — the theme is explicit: light default plus a manual toggle, matching satusd.com (see §5.3).
- I18N / locale-aware number formatting (grouping and separators are always en-US).
- Display currencies beyond the USD/CAD/INR of §5.6 — no arbitrary currency list, no currency conversion of the yield, index or FX tiles.
- Commentary features beyond §5.7, §5.8 and §3.10: no news sources other than the editor's `news-sources.json`, no news feed or headline list in the UI beyond the headlines a note cites, no per-tile notes, no history browser for past notes in the UI (the archive is `commentary.jsonl`), no "regenerate" button, no browser-side LLM calls, no in-browser note editor (editor's notes are files in `notes/`, §3.9).

---

## 12. Disclaimer (must appear in the UI footer)

> NOT INVESTMENT ADVICE. Prices are delayed by at least 15 minutes for commodities and Treasury yields. Bitcoin spot is sourced from Coinbase. Data sources may rate-limit or fail without notice.
