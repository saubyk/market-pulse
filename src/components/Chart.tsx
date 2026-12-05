import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { COLORS } from "../lib/theme";
import { fmtNum } from "../lib/format";
import {
  chartLayout,
  fmtAxisTime,
  labelIndices,
  nearestIndex,
  type ChartBox,
  type ChartPoint,
  type ChartRange,
} from "../lib/chart";

type Props = {
  points: ChartPoint[];
  range: ChartRange;
  color: string;
  prefix: string;
  decimals: number;
  // Index of the point under the pointer, or null. Owned by the panel so
  // its header can show the readout.
  hover: number | null;
  onHover: (index: number | null) => void;
};

// Room for the date labels underneath; the room for the price labels on
// the right is sized to the longest one (10px mono, about 6.5px a glyph).
const BOTTOM = 20;
const LABEL_GAP = 8;
const GLYPH = 6.5;
const TOP = 8;

// The expanded tile's price chart (SPEC §5.9): a hand-drawn SVG line with
// a light fill, like the sparkline, plus a price axis, date labels and a
// crosshair. It measures its own width so the text stays a fixed size —
// scaling a viewBox would scale the labels with it. Geometry and labels
// come from lib/chart.ts.
export function Chart({ points, range, color, prefix, decimals, hover, onHover }: Props) {
  const gradId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const narrow = width > 0 && width < 600;
  const height = narrow ? 170 : 210;
  // Whole-number ticks drop the decimals ("$4,000", not "$4,000.00"); the
  // ticks depend only on the values, so they are known before the layout.
  const ticks = chartLayout(points, { width: 1, height, top: TOP, right: 0, bottom: BOTTOM, left: 0 }).ticks;
  const tickDecimals = ticks.every(Number.isInteger) ? 0 : decimals;
  const tickLabel = (v: number) => prefix + fmtNum(v, tickDecimals);
  const RIGHT = Math.ceil(Math.max(4, ...ticks.map((v) => tickLabel(v).length)) * GLYPH) + LABEL_GAP + 4;
  const box: ChartBox = { width, height, top: TOP, right: RIGHT, bottom: BOTTOM, left: 0 };

  function track(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    onHover(nearestIndex(e.clientX - rect.left, points.length, box));
  }

  let body = null;
  if (width > 0) {
    const g = chartLayout(points, box);
    const line = points.map((p, i) => `${g.x(i).toFixed(1)},${g.y(p.v).toFixed(1)}`).join(" ");
    const floor = height - BOTTOM;
    const area = `0,${floor} ${line} ${g.x(points.length - 1).toFixed(1)},${floor}`;
    const labels = labelIndices(points.length, narrow ? 3 : 5);
    const hp = hover != null ? points[hover] : null;

    body = (
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`Price chart, ${range}`}
        // pan-y: a vertical swipe still scrolls the page, a horizontal
        // drag moves the crosshair.
        style={{ display: "block", touchAction: "pan-y", cursor: "crosshair" }}
        onPointerMove={track}
        onPointerDown={track}
        onPointerLeave={() => onHover(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            {/* var() colours must go through style, not attributes. */}
            <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.16 }} />
            <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
          </linearGradient>
        </defs>

        {g.ticks.map((v) => (
          <g key={v}>
            <line
              x1={0}
              x2={width - RIGHT}
              y1={g.y(v)}
              y2={g.y(v)}
              style={{ stroke: COLORS.border }}
              strokeWidth={1}
            />
            <text
              x={width - RIGHT + LABEL_GAP}
              y={g.y(v)}
              dominantBaseline="middle"
              style={{ fill: COLORS.muted, fontSize: 10, letterSpacing: "0.04em" }}
            >
              {tickLabel(v)}
            </text>
          </g>
        ))}

        {labels.map((i) => (
          <text
            key={i}
            x={g.x(i)}
            y={height - 5}
            textAnchor="middle"
            style={{ fill: COLORS.muted, fontSize: 10, letterSpacing: "0.1em" }}
          >
            {fmtAxisTime(points[i].t, range)}
          </text>
        ))}

        <polygon points={area} fill={`url(#${gradId})`} />
        <polyline
          points={line}
          fill="none"
          style={{ stroke: color }}
          strokeWidth={1.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {hp && hover != null ? (
          <g>
            <line
              x1={g.x(hover)}
              x2={g.x(hover)}
              y1={TOP}
              y2={floor}
              style={{ stroke: COLORS.muted }}
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <circle
              cx={g.x(hover)}
              cy={g.y(hp.v)}
              r={3.5}
              style={{ fill: color, stroke: COLORS.panel }}
              strokeWidth={1.5}
            />
          </g>
        ) : (
          <circle
            cx={g.x(points.length - 1)}
            cy={g.y(points[points.length - 1].v)}
            r={2.5}
            style={{ fill: color }}
          />
        )}
      </svg>
    );
  }

  return (
    <div ref={wrap} style={{ width: "100%", height }}>
      {body}
    </div>
  );
}
