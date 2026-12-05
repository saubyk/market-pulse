import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHART_RANGES,
  COINBASE_CHART,
  COINBASE_MAX_BARS,
  DEFAULT_RANGE,
  YAHOO_CHART_QUERY,
  candleWindows,
  chartLayout,
  fmtAxisTime,
  fmtReadoutTime,
  labelIndices,
  nearestIndex,
  niceTicks,
  parseCoinbaseCandles,
  parseYahooChart,
  rangeChange,
} from "./chart.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 3, 0);

test("the range switch offers 1D to 1Y, opens on 1M, and every range has a query for both sources", () => {
  assert.deepEqual(CHART_RANGES, ["1D", "1W", "1M", "3M", "1Y"]);
  assert.equal(DEFAULT_RANGE, "1M");
  for (const r of CHART_RANGES) {
    assert.ok(YAHOO_CHART_QUERY[r].range && YAHOO_CHART_QUERY[r].interval, `yahoo ${r}`);
    // Coinbase rejects any other bar size.
    assert.ok([60, 300, 900, 3600, 21600, 86400].includes(COINBASE_CHART[r].granularity), `coinbase ${r}`);
  }
});

test("candleWindows covers the whole range in requests Coinbase will accept", () => {
  for (const r of CHART_RANGES) {
    const w = candleWindows(r, NOW);
    const { granularity, spanMs } = COINBASE_CHART[r];
    assert.equal(w[0].start, NOW - spanMs, `${r} starts a full span back`);
    assert.equal(w[w.length - 1].end, NOW, `${r} ends now`);
    for (let i = 0; i < w.length; i++) {
      assert.ok((w[i].end - w[i].start) / (granularity * 1000) <= COINBASE_MAX_BARS, `${r} window ${i} within the bar limit`);
      if (i > 0) assert.equal(w[i].start, w[i - 1].end, `${r} windows are contiguous`);
    }
  }
  // A year of daily bars is more than one request holds; the rest fit in one.
  assert.equal(candleWindows("1Y", NOW).length, 2);
  for (const r of ["1D", "1W", "1M", "3M"] as const) assert.equal(candleWindows(r, NOW).length, 1);
});

const yahoo = (price: number, bars: [number, number | null][]) => ({
  meta: { regularMarketPrice: price },
  timestamp: bars.map((b) => b[0]),
  indicators: { quote: [{ close: bars.map((b) => b[1]) }] },
});

test("parseYahooChart keeps the bars that have a close, in time order, in ms", () => {
  const pts = parseYahooChart("gold", yahoo(3820, [[300, 3810], [100, 3800], [200, null], [400, 3820]]));
  assert.deepEqual(pts, [{ t: 100_000, v: 3800 }, { t: 300_000, v: 3810 }, { t: 400_000, v: 3820 }]);
});

test("parseYahooChart rescales yields reported as percent×10, and only yields", () => {
  const bars: [number, number][] = [[1, 50.1], [2, 50.22]];
  assert.deepEqual(parseYahooChart("tnx", yahoo(50.22, bars)).map((p) => p.v), [5.01, 5.022]);
  // Already in percent: left alone.
  assert.deepEqual(parseYahooChart("tyx", yahoo(5.378, [[1, 5.4], [2, 5.378]])).map((p) => p.v), [5.4, 5.378]);
  // A non-yield above 20 is just a price.
  assert.deepEqual(parseYahooChart("brent", yahoo(91.63, [[1, 92], [2, 91.63]])).map((p) => p.v), [92, 91.63]);
});

test("parseYahooChart throws when there is nothing to draw", () => {
  assert.throws(() => parseYahooChart("gold", yahoo(3820, [[1, 3800]])), /fewer than two/);
  assert.throws(() => parseYahooChart("gold", yahoo(3820, [[1, null], [2, null]])), /fewer than two/);
  assert.throws(() => parseYahooChart("gold", {}), /fewer than two/);
});

test("parseCoinbaseCandles takes the close, oldest first, once per timestamp", () => {
  // [time, low, high, open, close, volume], newest first, two windows overlapping at t=200.
  const rows = [
    [300, 1, 9, 5, 44100, 10],
    [200, 1, 9, 5, 44000, 10],
    [200, 1, 9, 5, 44000, 10],
    [100, 1, 9, 5, 43900, 10],
    ["bad"],
    null,
  ];
  assert.deepEqual(parseCoinbaseCandles(rows), [
    { t: 100_000, v: 43900 },
    { t: 200_000, v: 44000 },
    { t: 300_000, v: 44100 },
  ]);
  assert.throws(() => parseCoinbaseCandles({ message: "rate limited" }), /not a list/);
  assert.throws(() => parseCoinbaseCandles([[100, 1, 9, 5, 43900, 10]]), /fewer than two/);
});

test("rangeChange is last against first", () => {
  const c = rangeChange([{ t: 1, v: 100 }, { t: 2, v: 130 }, { t: 3, v: 110 }]);
  assert.deepEqual(c, { abs: 10, pct: 10 });
  assert.equal(rangeChange([{ t: 1, v: 100 }]), null);
});

test("niceTicks returns round values inside the range", () => {
  assert.deepEqual(niceTicks(3712, 3835), [3750, 3800]);
  assert.deepEqual(niceTicks(0, 100), [0, 50, 100]);
  assert.deepEqual(niceTicks(4.98, 5.41), [5, 5.2, 5.4]);
  assert.deepEqual(niceTicks(5, 5), [5]);
  for (const [lo, hi] of [[41000, 52000], [0.31, 0.37], [159.2, 161.1]]) {
    const t = niceTicks(lo, hi);
    assert.ok(t.length >= 2 && t.length <= 6, `${lo}-${hi} gives ${t.length} ticks`);
    assert.ok(t.every((v) => v >= lo && v <= hi), `${lo}-${hi} ticks inside`);
  }
});

const BOX = { width: 500, height: 200, top: 10, right: 60, bottom: 20, left: 0 };

test("chartLayout spaces points evenly and keeps the line inside the frame", () => {
  // Uneven timestamps (a weekend gap) still land evenly spaced.
  const pts = [{ t: 0, v: 10 }, { t: DAY, v: 20 }, { t: 4 * DAY, v: 15 }];
  const g = chartLayout(pts, BOX);
  assert.equal(g.x(0), 0);
  assert.equal(g.x(1), 220);
  assert.equal(g.x(2), 440);
  // Higher values are higher on screen, and neither extreme touches the edge.
  assert.ok(g.y(20) < g.y(10));
  assert.ok(g.y(20) > BOX.top && g.y(10) < BOX.height - BOX.bottom);
  // A flat series still has a drawable scale.
  const flat = chartLayout([{ t: 0, v: 5 }, { t: 1, v: 5 }], BOX);
  assert.ok(isFinite(flat.y(5)) && flat.max > flat.min);
});

test("nearestIndex maps a pointer position to the closest point, clamped", () => {
  assert.equal(nearestIndex(0, 3, BOX), 0);
  assert.equal(nearestIndex(100, 3, BOX), 0);
  assert.equal(nearestIndex(120, 3, BOX), 1);
  assert.equal(nearestIndex(440, 3, BOX), 2);
  assert.equal(nearestIndex(499, 3, BOX), 2); // over the price labels
  assert.equal(nearestIndex(-20, 3, BOX), 0);
});

test("labelIndices spreads labels across the points, inset from the edges", () => {
  assert.deepEqual(labelIndices(101, 4), [13, 38, 63, 88]);
  // Never more labels than distinct positions.
  assert.deepEqual(labelIndices(2, 4), [0, 1]);
  assert.deepEqual(labelIndices(1, 4), []);
});

test("axis and readout labels fit the range", () => {
  const t = Date.UTC(2026, 11, 2, 14, 30);
  assert.equal(fmtAxisTime(t, "1D", "UTC"), "14:30");
  assert.equal(fmtAxisTime(t, "1W", "UTC"), "DEC 2");
  assert.equal(fmtAxisTime(t, "3M", "UTC"), "DEC 2");
  assert.equal(fmtAxisTime(t, "1Y", "UTC"), "DEC ’26");
  assert.equal(fmtReadoutTime(t, "1D", "UTC"), "DEC 2 · 14:30");
  assert.equal(fmtReadoutTime(t, "1M", "UTC"), "DEC 2 · 14:30");
  assert.equal(fmtReadoutTime(t, "1Y", "UTC"), "DEC 2, 2026");
  // Local time by default, like the dashboard's clock.
  assert.equal(fmtAxisTime(t, "1D", "Asia/Tokyo"), "23:30");
});
