# Market Pulse

A zero-config, browser-only dashboard showing eight financial instruments organized into four categories:

![Market Pulse dashboard](docs/screenshot.png)

| Category | Instrument | Source | Freshness |
|---|---|---|---|
| **Scarce Assets** | Bitcoin (`BTC-USD`) | Coinbase spot + CoinGecko 24h history | **Live** (8s polling) |
| **Scarce Assets** | Gold (`GC=F`) | Yahoo Finance (proxied) | ~15 min delayed |
| **Energy & Metals** | Copper (`HG=F`) | Yahoo Finance (proxied) | ~15 min delayed |
| **Energy & Metals** | Brent Crude (`BZ=F`) | Yahoo Finance (proxied) | ~15 min delayed |
| **US Treasuries** | US 10Y Yield (`^TNX`) | Yahoo Finance (proxied) | ~15 min delayed |
| **US Treasuries** | US 30Y Yield (`^TYX`) | Yahoo Finance (proxied) | ~15 min delayed |
| **Currencies** | USD/JPY (`JPY=X`) | Yahoo Finance (proxied) | ~15 min delayed |
| **Currencies** | US Dollar Index (`DX-Y.NYB`) | Yahoo Finance (proxied) | ~15 min delayed |

Prices for the four dollar-priced instruments (Bitcoin, gold, copper, Brent) can be shown in **USD, CAD or INR** — see [Currency](#currency). A collapsed **Today's read** row under the header carries a short daily note, written by Claude from the day's figures, that puts the numbers in context — see [Today's read](#todays-read). When there is a big event worth calling out, an **Editor's note** row above it carries the site editor's own commentary, which the daily note also takes into account — see [Editor's notes](#editors-notes).

No backend, no API keys, no auth. Deploys as static files to Netlify, Vercel, GitHub Pages, or Cloudflare Pages.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static bundle in dist/
npm run preview  # serve dist/
npm test         # unit tests for the CI scripts (Node's built-in runner)
```

## Live vs delayed

Bitcoin is fetched directly from Coinbase's public spot endpoint (CORS-enabled) and refreshes every 8 seconds. The 24-hour reference price and sparkline for BTC come from CoinGecko, refreshed every 5 minutes.

Copper, Brent crude, Treasury yields (10Y/30Y), gold, USD/JPY, and the US Dollar Index come from Yahoo Finance's unofficial chart endpoint. Yahoo does not send `Access-Control-Allow-Origin`, so the request is proxied. The data is 15-minute delayed, so each symbol is polled every 5 minutes and the seven fetches are staggered ~400ms apart to stay under the free proxies' per-IP burst limits.

The Treasury yields (`^TNX`, `^TYX`) are Cboe indices that stop updating at 3pm ET, while the cash Treasury market keeps trading into the evening. After the close the two yield tiles swap `DLY 15m` for `CLOSE 3PM ET`, so a gap against a live quote elsewhere reads as the index close, not a stale fetch.

## Currency

The header carries a `USD · CAD · INR` picker. It converts exactly the four instruments that are dollar amounts — Bitcoin, gold, copper and Brent — including their absolute change and the unit in their sublabel (`$/oz` → `C$/oz`). The other four tiles never convert: the 10Y and 30Y yields are percentages, the Dollar Index is a unitless index, and USD/JPY is itself a USD pair. Percent changes are identical in every currency, by definition.

The rate comes from Yahoo (`CAD=X` / `INR=X`) on the same 5-minute poll and through the same proxy rotation as the tiles, and only the selected currency's rate is fetched — USD is the base, so the default view issues no extra request. Conversion happens at render time: quotes are fetched and cached in USD, so switching currency never disturbs a poll loop or a stored last-good value.

Because that FX quote is *itself* 15-minute delayed, the footer names the rate actually applied (`FX USD/CAD 1.3764 · UPD 14:32:08`) — Bitcoin's spot price is live, but its converted value is only as fresh as the rate. If the rate hasn't arrived yet, or can't be fetched at all, the tiles show honest USD with a `$` prefix and the footer says so rather than displaying a number the app can't back up. The choice persists in `localStorage` under `mp-currency`.

## Price charts

Click any tile and it opens in place into a full-width price chart, with a `1D · 1W · 1M · 3M · 1Y` switch (it opens on `1M` and remembers the last range you picked). The chart is a single line with a price axis and date labels; move the pointer or a finger across it to read the price at any point, and the header shows the move over the range — in basis points for the two yields. One tile is open at a time; click it again or press Escape to close it.

Charts are fetched only while a tile is open, so the default dashboard makes the same requests it always did. The seven Yahoo tiles use the same endpoint and proxy rotation as their prices, so the chart is 15-minute delayed too. Bitcoin's chart comes from Coinbase's exchange candles — the same exchange as its live price, because prices differ between venues — while its sparkline stays on CoinGecko. Points are spaced evenly rather than by clock time, so overnight and weekend closures leave no flat gaps.

Charts are always in USD, whatever the currency picker says: converting a year of history at today's rate would show prices that never existed. The four dollar-priced tiles say `CHART IN USD` while another currency is selected. There are no candlesticks, indicators or comparisons — see SPEC §5.9 and §11.

## Today's read

Under the header sits a one-line `TODAY'S READ — <headline> READ ▾` row. Click it and you get three or four short paragraphs of opinion (300 words at most), written in the first person from a standing view (fiscal dominance, a slowly eroding dollar, energy as the accelerant — see below): the day's call, whether yesterday's held, the relevant geopolitical news woven in with the cited headlines linked beneath, and what the note would own and what would prove it wrong; a strip of week / month / year-to-date moves for the eight tiles, and an `AI-generated … not investment advice` footer. It's collapsed by default so the dashboard still fits one screen; the choice persists in `localStorage` under `mp-commentary-open`. Notes are written per trading session, so on a weekend, a holiday, or a weekday before that day's note has landed, the row is labelled `LAST READ · SEP 4` rather than calling Friday's read today's.

The note is a static file (`public/data/commentary.json`) written once a day by the CI job described under [Daily snapshot log and commentary](#daily-snapshot-log-and-commentary) — the browser fetches it from the site's own origin. No key, no LLM call, nothing dynamic on the client. If the file isn't there (a fresh clone, a fork that hasn't enabled the job) the row simply doesn't appear. If it's more than four days old — Friday's note is current through a Monday holiday — the row says `no commentary since <date>` rather than passing off an old note as current.

A self-hosted copy — `npm run dev`, or a `dist/` you serve yourself — only carries the note it was last pulled or built with, so whenever that local note isn't today's the dashboard also checks the copy the job commits to this repo's `main` (raw.githubusercontent.com sends CORS headers, so no proxy is involved) and shows whichever is newer, re-checking hourly. A missing local file still means no row: a fork that has never run the job won't display this repo's note. If you fork and run your own job, point `COMMENTARY_REMOTE_URL` in `src/lib/commentary.ts` at your repo, or set it to `""` to stay strictly on your own origin.

## CORS proxy caveat

Yahoo sends no CORS headers, so its requests must be proxied. The primary proxy is a **self-hosted Cloudflare Worker** (source and one-command deploy in `worker/`): it forwards only Yahoo's v8 chart endpoint, adds CORS headers, and caches responses at the edge for 2 minutes so all visitors share one Yahoo fetch per symbol. The free Workers tier (100k requests/day) is far more than this dashboard can use.

The deployed worker is **origin-locked**: it answers requests from satusd.com and from localhost (so `npm run dev` of any clone gets the fast path), and 403s everything else. A *deployed* fork therefore falls through to the public proxies until you deploy your own worker (below) — edit `ALLOWED_ORIGINS` in `worker/index.js` to your own domain.

The free public proxies remain in the rotation as fallback, so a fresh clone works without deploying anything — but don't count on them alone: `corsproxy.io`'s free tier now serves **only localhost/dev origins** (it 403s in production as of mid-2026), `api.allorigins.win/raw` is valid but often slow (10–20s) or 5xx, and `api.codetabs.com` gets throttled by Yahoo's edge. Resilience comes from layering:

- **Rotation** — each request tries the proxies in order (worker first), validating the JSON *inside* the loop so a proxy that answers `200` with junk (an HTML interstitial, "Edge: Too Many Requests") falls through to the next instead of poisoning the tile.
- **Per-attempt timeout** — each proxy attempt is capped at 8s (`AbortController`) so one stalled proxy can't hold up the tick.
- **Retry** — if a full rotation fails, the fetcher pauses ~700ms and runs the rotation once more, which clears most transient single-tick failures.

**Deploying your own worker** (recommended for forks): `cd worker && npx wrangler deploy` (needs a free Cloudflare account), then replace the first entry of the `PROXIES` array in `src/lib/fetchers.ts` with your worker's URL plus `/?url=`. The rotation lives in `fetchYahooOnce`; the retry wrapper is `fetchYahoo`.

The worker also accepts non-browser requests (no `Origin`) that carry an `X-MP-Token` header matching its `MP_PROXY_TOKEN` secret — used only by the daily snapshot job below. `npx wrangler secret put MP_PROXY_TOKEN` enables it; leaving the secret unset turns the path off.

## Editor's notes

Occasional, hand-written commentary on current events lives in `notes/`, one Markdown file per note with a three-line header — `title`, `date` (written, and first shown) and `until` (last day shown, inclusive; required). `notes/README.md` has the format. `scripts/notes.mjs` compiles them into `public/data/notes.json` at the start of `npm run dev` and every build, and fails the build on a malformed note. While a note is active it appears as a collapsed **Editor's note** row above Today's read, and the next daily commentary run hands it to Claude; with no active note there is no row at all. Only one note is shown at a time: if several are within their dates, the newest wins, on the page and in Claude's prompt alike. That note and the news headlines (below) are the only outside sources the daily note may draw on; the editor's note is cited as the editor's and tested against the numbers rather than repeated. Publishing a note is a push to `main`. (SPEC §3.9, §5.8.)

## Daily snapshot log and commentary

Independently of the live dashboard, a GitHub Action (`.github/workflows/daily-commentary.yml`) runs `scripts/snapshot.mjs` on weekdays after the US close and appends one JSON line per exchange session — every instrument's settled close (the daily bar, not the last trade), previous close and timestamp, plus BTC spot and its 24h reference, plus four **context series** that never appear on the dashboard but feed the commentary as cross-checks (S&P 500, the 5-year Treasury yield, the MOVE index of Treasury-market volatility, and the VIX) — to `public/data/snapshots.jsonl`, then commits it and triggers the satusd.com deploy. The line is dated by the session it describes, not by the clock: GitHub delays scheduled runs on public repos by hours, not minutes, and a run that lands after the futures reopen or past midnight would otherwise record a live print under the wrong day ([#8](https://github.com/saubyk/market-pulse/issues/8)). Re-running for the same session replaces that line rather than duplicating it; a weekend or holiday run just re-records Friday's. The dashboard's own fetching (and the 30-day sparkline) is untouched; this log is the raw material for the daily commentary of [issue #6](https://github.com/saubyk/market-pulse/issues/6).

Run it by hand with `node scripts/snapshot.mjs` (add `--history-out file.json` to also dump a year of daily closes per symbol, BTC included). `node scripts/stats.mjs --history file.json` then turns that dump plus the log into a **stats pack** — per-instrument 1d/1w/1m/3m/YTD moves, 52-week range position, realized-volatility regime, and cross-asset reads (30Y–10Y and 30Y–5Y curves, BTC in gold ounces, copper/gold, the dollar's own move), the context series included. Those are the only facts the commentary is allowed to cite; `scripts/trends.mjs` is the pure, tested module behind it (SPEC §3.7).

The last step, `scripts/commentary.mjs`, hands that stats pack to **Claude Fable 5.2** and writes an opinionated note — a headline that states the call and three or four short first-person paragraphs arguing it from the interplay of yields, curve, dollar, commodities and gold/BTC — to `public/data/commentary.json` (latest) and `public/data/commentary.jsonl` (every day). The note argues from a standing thesis, which is this site's editorial lean on purpose: the US is in fiscal dominance, dollar primacy is eroding rather than collapsing, and energy is the accelerant, so the long bond, dollar savers and oil-importing currencies pay while gold, hard assets and bitcoin-as-liquidity-hedge benefit. It is also given its own previous note and asked to say whether that read held, and it closes with what it would own and the level or condition that would prove it wrong. It sees the eight tiles only: the currency picker's USD/CAD and USD/INR rates are a display preference and are never given to it or commented on. The four context series are given to it as cross-checks only — equities confirming a boom or a financing squeeze, term premium against the policy rate, bond-market stress, fear or complacency — never to lead with, and quoted when used since readers can't see them. The prompt keeps it honest rather than balanced: when the numbers contradict the thesis it has to say so and say what would change its mind; every figure comes from the pack with its horizon named; general macro logic is allowed but outside events only from the news headlines and an active editor's note; levels and directional views are fine but nothing addressed to the reader's own money, no percentage probabilities, no invented events; and an explicit "markets were closed" framing on non-trading days. The answer is schema-constrained JSON with a hard 300-word ceiling on the body: a draft that runs over it (or fails any other check) is sent back to be rewritten, up to three drafts per run, rather than truncated or shipped. Server-side refusal fallbacks are on and the model that actually answered is recorded in the file. A session that already has a note is skipped without calling the API — weekend and holiday runs resolve to Friday's session — so notes are written for trading days only; tick `regenerate` on a manual run (or pass `--force`) to rewrite one. It needs an `ANTHROPIC_API_KEY` repo secret (the Anthropic SDK is a devDependency used only here — it never enters the browser bundle); without the secret the step prints a notice and the snapshot still commits, so forks lose nothing by leaving it unset. Roughly $2–3/month at Fable 5.1 rates; Fable 5.2 is cheaper per token. `node scripts/commentary.mjs --stats stats.json --news news.json --dry-run` shows the exact prompt without calling the API. (SPEC §3.8.) It tries Yahoo directly, then the worker with `MP_PROXY_TOKEN` if that env var is set (GitHub's runner IPs are often blocked by Yahoo, so forks that want reliable snapshots should deploy their own worker and add the token as a repo secret of the same name), then the public proxies. A day where some sources fail is still recorded, with the failed keys listed under `errors`.

**News.** Before the note is written, `scripts/news.mjs` reads the RSS feeds listed in `news-sources.json`. The editor chooses these; currently they are Drop Site News, The Electronic Intifada, The Grayzone and MintPress News, plus CoinDesk, The Rage and Protos for bitcoin. It hands Claude up to 16 headlines from the last 72 hours, and up to 6 more from the bitcoin outlets — only items that mention bitcoin, used only to explain bitcoin's own move — and Claude weaves the relevant ones into the same note — one macro-and-geopolitics read, not a separate news section. Developments with a route into these markets (oil supply and shipping, sanctions, conflict risk, the dollar) are brought in where they matter to the argument, credited to their outlet, tested against the numbers, and given directional calls (e.g. "bullish for Brent"); no price targets or trade advice. The headlines the note cites are linked beneath it. A feed that fails is skipped (feeds that block GitHub's servers are retried through the Cloudflare worker); with no usable headlines the note is written on the numbers alone. To change outlets, edit `news-sources.json` (a `name` and an RSS/Atom `feed` URL each; optionally `"topic": "bitcoin"` and a `windowHours` look-back for an outlet that publishes rarely) and push. (SPEC §3.10.)

(See `SPEC.md` §9 for other contingencies — Yahoo crumb/cookie requirements, CoinGecko rate limits, etc.)

## Error handling

Each tile manages its own loading and error state. A failure in one fetch never affects another tile. When a Yahoo tile that has already loaded hits a transient failure, it keeps showing its last good price — the `UPD` timestamp reveals how stale it is — rather than blanking to "fetch failed". Only a tile that has *never* loaded shows the error state. Disconnecting the network keeps the last values frozen (timestamps stop advancing); reconnecting refreshes them on the next successful tick.

The last good quote for each Yahoo tile is also persisted to `localStorage`, so on a cold page load the tiles immediately show the previous session's prices (honestly stale, per their `UPD` timestamps) while the first fetch is in flight — and a visitor only ever sees "fetch failed" if every proxy fails on a browser that has never successfully loaded that tile.

## Layout

- Centered, max-width 980px; sections always stack, so desktop shows at most two tiles per row
- 4 categorized sections (Scarce Assets, Energy & Metals, US Treasuries, Currencies), 2 tiles each, compact enough that the whole dashboard fits one desktop viewport height without scrolling
- Header (clock + date + currency picker + theme toggle), source/disclaimer footer
- **Responsive:** each section is a two-column grid that collapses to a single stacked column at ≤640px (page/tile padding tightens, the title scales fluidly with `clamp`, readable down to ~320px). Sections stack vertically at every width, so desktop never shows more than two tiles per row. The breakpoint lives in `src/styles.css` (`.tile-grid`, `.app-shell`, `.app-frame`, `.tile`).
- Aesthetic target: refined Bloomberg terminal, not crypto-bro dashboard

## Theming

Light by default, dark via the moon/sun toggle in the header. The palette is shared with [satusd.com](https://satusd.com/) — the tokens live as CSS custom properties in `src/styles.css` (`:root` light, `:root[data-theme="dark"]` dark). The choice persists in `localStorage` under the `theme` key, the same one satusd.com uses, so when the dashboard is served at `satusd.com/market-pulse` the preference carries across both pages. An inline script in `index.html` applies the saved theme before first paint to avoid a flash. OS `prefers-color-scheme` is deliberately ignored, matching satusd.com.

## Deploying as a sub-route

By default, `npm run build` produces a root-relative bundle that drops onto any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages) and works at the domain root.

If you need to serve the dashboard from a sub-path instead — e.g. `example.com/market-pulse/` — use:

```bash
npm run build:satusd
```

That builds with Vite's `--base=/market-pulse/` so asset URLs resolve under the sub-path. Copy the resulting `dist/` into your host's `market-pulse/` directory.

This repo also ships a `.github/workflows/deploy-satusd.yml` Action that builds and pushes the output to `saubyk/satusd.com`. It is specific to the satusd.com deploy and is irrelevant to other forks — feel free to delete it if you're using market-pulse elsewhere.

## Disclaimer

Not investment advice. Prices are delayed by at least 15 minutes for commodities and Treasury yields. Bitcoin spot is sourced from Coinbase. Data sources may rate-limit or fail without notice.
