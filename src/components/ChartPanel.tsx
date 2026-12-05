import { useEffect, useState } from "react";
import { COLORS } from "../lib/theme";
import { fmtChg, fmtNum, fmtPct } from "../lib/format";
import { fetchCoinbaseCandles, fetchYahooChart } from "../lib/fetchers";
import {
  CHART_RANGES,
  COINBASE_CHART,
  YAHOO_CHART_QUERY,
  candleWindows,
  fmtReadoutTime,
  loadRange,
  parseCoinbaseCandles,
  parseYahooChart,
  rangeChange,
  saveRange,
  type ChartKey,
  type ChartPoint,
  type ChartRange,
} from "../lib/chart";
import { Chart } from "./Chart";

// Same cadence as the Yahoo tiles; nothing runs while no tile is open.
const REFRESH_MS = 5 * 60_000;

// Bitcoin from Coinbase (the tile's own exchange), everything else from
// the Yahoo endpoint and proxy rotation the tiles use.
async function fetchChart(key: ChartKey, range: ChartRange): Promise<ChartPoint[]> {
  if (key === "btc") {
    const { granularity } = COINBASE_CHART[range];
    const rows = await Promise.all(
      candleWindows(range, Date.now()).map((w) => fetchCoinbaseCandles(granularity, w.start, w.end)),
    );
    return parseCoinbaseCandles(rows.flat());
  }
  const q = YAHOO_CHART_QUERY[range];
  return fetchYahooChart(key, q.range, q.interval, (result) => parseYahooChart(key, result));
}

type Props = {
  chartKey: ChartKey;
  // "$" for the dollar-priced tiles, "" for yields, the index and USD/JPY.
  prefix: string;
  decimals: number;
  // Yields: the move over the range is quoted in basis points.
  yieldLike?: boolean;
  // Shown beside the range switch, e.g. "CHART IN USD" while the tile
  // above is converted to another currency.
  note?: string | null;
};

// The chart under an expanded tile (SPEC §5.9, issue #12): a range switch,
// the move over the range (or the point under the pointer), and the
// chart. It owns its fetching: one request when it opens or the range
// changes, then every five minutes while it stays open. A failed refresh
// keeps the last good chart; with nothing to show it says so, and the
// tile above is unaffected either way.
export function ChartPanel({ chartKey, prefix, decimals, yieldLike = false, note }: Props) {
  const [range, setRange] = useState<ChartRange>(loadRange);
  const [data, setData] = useState<{ range: ChartRange; points: ChartPoint[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setHover(null);
    async function tick() {
      try {
        const points = await fetchChart(chartKey, range);
        if (cancelled) return;
        setData({ range, points });
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }
    tick();
    const id = setInterval(tick, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [chartKey, range]);

  function pick(next: ChartRange) {
    setRange(next);
    saveRange(next);
  }

  // Points for the range on screen only: never last range's line under
  // this range's button.
  const points = data?.range === range ? data.points : null;
  const change = points ? rangeChange(points) : null;
  const color = !change || change.abs === 0 ? COLORS.textDim : change.abs > 0 ? COLORS.up : COLORS.down;
  const hp = points && hover != null ? points[Math.min(hover, points.length - 1)] : null;

  return (
    <div className="chart-panel">
      <div className="chart-bar">
        <span className="chart-ranges" role="group" aria-label="Chart range">
          {CHART_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              className="ccy-btn chart-range"
              aria-pressed={range === r}
              onClick={() => pick(r)}
            >
              {r}
            </button>
          ))}
          {note ? <span className="chart-note">{note}</span> : null}
        </span>

        <span className="chart-readout" aria-live="off">
          {hp ? (
            <>
              <span style={{ color: COLORS.muted }}>{fmtReadoutTime(hp.t, range)}</span>
              <span style={{ color: COLORS.text }}>{prefix + fmtNum(hp.v, decimals)}</span>
            </>
          ) : change ? (
            <>
              <span style={{ color: COLORS.muted }}>{range} change</span>
              <span style={{ color }}>
                {yieldLike
                  ? `${fmtChg(change.abs * 100, 1)}bp`
                  : `${fmtChg(change.abs, decimals)} ${fmtPct(change.pct)}`}
              </span>
            </>
          ) : null}
        </span>
      </div>

      {points ? (
        <Chart
          points={points}
          range={range}
          color={color}
          prefix={prefix}
          decimals={decimals}
          hover={hover}
          onHover={setHover}
        />
      ) : (
        <div className="chart-empty" style={{ color: failed ? COLORS.down : COLORS.muted }}>
          {failed ? "Chart data unavailable — retrying every 5 minutes" : "Loading chart…"}
        </div>
      )}
    </div>
  );
}
