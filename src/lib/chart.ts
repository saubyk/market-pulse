import type { YahooKey } from "./fetchers";

// Pure logic behind the expanded tile's price chart (SPEC §5.9, issue
// #12): which bars each range asks for, turning the two sources' payloads
// into points, and the geometry and labels the SVG is drawn from. No
// fetching and no DOM here — the requests live in fetchers.ts and the
// drawing in components/Chart.tsx — so this file runs under node --test.

export type ChartRange = "1D" | "1W" | "1M" | "3M" | "1Y";
export const CHART_RANGES: ChartRange[] = ["1D", "1W", "1M", "3M", "1Y"];
export const DEFAULT_RANGE: ChartRange = "1M";

// The eight tiles. The currency picker's rates are not tiles and have no
// chart.
export type ChartKey = "btc" | Exclude<YahooKey, "cad" | "inr">;

export type ChartPoint = { t: number; v: number };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Yahoo's chart endpoint, the one the tiles already use, asked for a
// different span and bar size per range. "5d" is five trading days: a
// week. Intraday bars only where the span is short enough to draw them.
export const YAHOO_CHART_QUERY: Record<ChartRange, { range: string; interval: string }> = {
  "1D": { range: "1d", interval: "5m" },
  "1W": { range: "5d", interval: "30m" },
  "1M": { range: "1mo", interval: "60m" },
  "3M": { range: "3mo", interval: "1d" },
  "1Y": { range: "1y", interval: "1d" },
};

// Coinbase Exchange candles for Bitcoin — the same exchange as the tile's
// live price, since prices differ between venues. Coinbase accepts only
// these bar sizes (seconds) and returns at most COINBASE_MAX_BARS per
// request.
export const COINBASE_CHART: Record<ChartRange, { granularity: number; spanMs: number }> = {
  "1D": { granularity: 300, spanMs: DAY },
  "1W": { granularity: 3600, spanMs: 7 * DAY },
  "1M": { granularity: 21600, spanMs: 30 * DAY },
  "3M": { granularity: 86400, spanMs: 91 * DAY },
  "1Y": { granularity: 86400, spanMs: 365 * DAY },
};
export const COINBASE_MAX_BARS = 300;

// The request windows (ms, oldest first) covering `range` up to `now`,
// each within Coinbase's per-request bar limit. Only 1Y needs two.
export function candleWindows(range: ChartRange, now: number): { start: number; end: number }[] {
  const { granularity, spanMs } = COINBASE_CHART[range];
  const step = granularity * 1000 * COINBASE_MAX_BARS;
  const out: { start: number; end: number }[] = [];
  for (let start = now - spanMs; start < now; start += step) {
    out.push({ start, end: Math.min(start + step, now) });
  }
  return out;
}

// One Yahoo chart result -> points, oldest first. Bars without a close
// (Yahoo pads sessions with nulls) are dropped. The yield tickers carry
// the tile's quirk: reported as percent (4.53) or percent×10 (45.3),
// decided from the quote's own price as parseYahoo does. Throws when
// there is nothing to draw, so the caller's proxy rotation moves on.
export function parseYahooChart(key: ChartKey, result: any): ChartPoint[] {
  const timestamps: unknown[] = result?.timestamp ?? [];
  const closes: unknown[] = result?.indicators?.quote?.[0]?.close ?? [];
  const yieldKey = key === "tnx" || key === "tyx";
  const divisor = yieldKey && result?.meta?.regularMarketPrice > 20 ? 10 : 1;
  const points: ChartPoint[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const v = closes[i];
    if (typeof t !== "number" || typeof v !== "number" || !isFinite(v)) continue;
    points.push({ t: t * 1000, v: v / divisor });
  }
  return ordered(points);
}

// Coinbase candle rows are [time s, low, high, open, close, volume],
// newest first; several windows may be concatenated and may overlap at
// the seam. -> points on the close, oldest first, one per timestamp.
export function parseCoinbaseCandles(rows: unknown): ChartPoint[] {
  if (!Array.isArray(rows)) throw new Error("Coinbase candles: not a list");
  const points: ChartPoint[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const t = row[0];
    const v = row[4];
    if (typeof t !== "number" || typeof v !== "number" || !isFinite(v)) continue;
    points.push({ t: t * 1000, v });
  }
  return ordered(points);
}

function ordered(points: ChartPoint[]): ChartPoint[] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const out = sorted.filter((p, i) => i === 0 || p.t !== sorted[i - 1].t);
  if (out.length < 2) throw new Error("chart: fewer than two points");
  return out;
}

// The move across the points shown: last against first.
export function rangeChange(points: ChartPoint[]): { abs: number; pct: number } | null {
  if (points.length < 2) return null;
  const first = points[0].v;
  const last = points[points.length - 1].v;
  if (first === 0) return null;
  return { abs: last - first, pct: ((last - first) / first) * 100 };
}

// Round axis values inside [min, max]: steps of 1, 2 or 5 times a power
// of ten, about `target` of them.
export function niceTicks(min: number, max: number, target = 4): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const ticks: number[] = [];
  for (let k = Math.ceil(min / step); k * step <= max + step * 1e-9; k++) {
    // k * step, not repeated addition, so 0.1 steps don't drift.
    ticks.push(Number((k * step).toPrecision(12)));
  }
  return ticks;
}

export type ChartBox = { width: number; height: number; top: number; right: number; bottom: number; left: number };

// Where everything goes. Points are spaced evenly by position, not by
// time, so the hours a market is shut (overnight, weekends) take no room
// and the line has no flat gaps. The value axis gets a little headroom so
// the line never touches the frame.
export function chartLayout(points: ChartPoint[], box: ChartBox) {
  const innerW = Math.max(1, box.width - box.left - box.right);
  const innerH = Math.max(1, box.height - box.top - box.bottom);
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    if (p.v < lo) lo = p.v;
    if (p.v > hi) hi = p.v;
  }
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
  const min = lo - pad;
  const max = hi + pad;
  const last = Math.max(1, points.length - 1);
  const x = (i: number) => box.left + (i / last) * innerW;
  const y = (v: number) => box.top + innerH - ((v - min) / (max - min)) * innerH;
  return { x, y, min, max, innerW, innerH, ticks: niceTicks(min, max) };
}

// The point under a pointer at horizontal position `px` (same units as
// the box), clamped to the ends.
export function nearestIndex(px: number, count: number, box: ChartBox): number {
  const innerW = Math.max(1, box.width - box.left - box.right);
  const i = Math.round(((px - box.left) / innerW) * (count - 1));
  return Math.min(count - 1, Math.max(0, i));
}

// `n` positions spread across the points for date labels, inset from the
// edges so the first and last labels are not clipped.
export function labelIndices(count: number, n: number): number[] {
  if (count < 2 || n < 1) return [];
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = Math.round(((k + 0.5) / n) * (count - 1));
    if (out[out.length - 1] !== i) out.push(i);
  }
  return out;
}

// Axis label for a point: the time of day on 1D, the day up to 3M, the
// month and year on 1Y. Local time, like the dashboard's clock;
// `timeZone` exists for tests.
export function fmtAxisTime(t: number, range: ChartRange, timeZone?: string): string {
  const d = new Date(t);
  if (range === "1D") {
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  }
  if (range === "1Y") {
    const month = d.toLocaleDateString("en-US", { month: "short", timeZone }).toUpperCase();
    const year = d.toLocaleDateString("en-US", { year: "2-digit", timeZone });
    return `${month} ’${year}`;
  }
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone }).toUpperCase();
}

// The hover readout's timestamp: day and time where the bars are
// intraday, the full date where they are daily.
export function fmtReadoutTime(t: number, range: ChartRange, timeZone?: string): string {
  const d = new Date(t);
  if (range === "3M" || range === "1Y") {
    return d
      .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone })
      .toUpperCase();
  }
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone }).toUpperCase();
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  return `${day} · ${time}`;
}

// The last range picked is remembered; which tile was open is not, so the
// dashboard always loads compact.
const STORAGE_KEY = "mp-chart-range";

export function loadRange(): ChartRange {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && (CHART_RANGES as string[]).includes(saved)) return saved as ChartRange;
  } catch {
    // private mode / storage disabled — fall through to the default
  }
  return DEFAULT_RANGE;
}

export function saveRange(range: ChartRange) {
  try {
    localStorage.setItem(STORAGE_KEY, range);
  } catch {
    // best-effort, same as the currency picker
  }
}
