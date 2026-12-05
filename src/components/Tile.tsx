import { COLORS, FONTS } from "../lib/theme";
import { fmtNum, fmtChg, fmtPct, fmtTime } from "../lib/format";
import { Sparkline } from "./Sparkline";
import { LiveDot } from "./LiveDot";
import type { ReactNode } from "react";
import type { TradingSession } from "../lib/fetchers";

export type TileState = {
  loading: boolean;
  error?: boolean;
  price?: number;
  previousClose?: number;
  history?: number[];
  lastUpdate?: number;
  session?: TradingSession;
};

type Props = {
  ticker: string;
  name: string;
  sublabel: string;
  pricePrefix?: string;
  priceDecimals?: number;
  changeDecimals?: number;
  live?: boolean;
  // Replaces the DLY 15m tag once the market has closed (fmtCloseTag).
  closeTag?: string | null;
  state: TileState;
  index: number;
  // Expand-in-place chart (SPEC §5.9). `onToggle` makes the tile's own
  // content one big button; `open` spans the tile across its row and
  // renders `children` (the chart panel) underneath.
  open?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
};

export function Tile({
  ticker,
  name,
  sublabel,
  pricePrefix = "",
  priceDecimals = 2,
  changeDecimals = 2,
  live = false,
  closeTag,
  state,
  index,
  open = false,
  onToggle,
  children,
}: Props) {
  const { loading, error, price, previousClose, history, lastUpdate } = state;

  const hasChange = price != null && previousClose != null;
  const change = hasChange ? price! - previousClose! : 0;
  const changePct = hasChange ? (change / previousClose!) * 100 : 0;
  const direction: "up" | "down" | "flat" =
    !hasChange ? "flat" : change > 0 ? "up" : change < 0 ? "down" : "flat";
  const changeColor =
    direction === "up"
      ? COLORS.up
      : direction === "down"
        ? COLORS.down
        : COLORS.textDim;
  const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "—";

  const priceStr =
    price != null ? pricePrefix + fmtNum(price, priceDecimals) : null;

  return (
    <div
      className={open ? "tile tile-open" : "tile"}
      style={{
        border: `1px solid ${COLORS.border}`,
        background: COLORS.panel,
        boxShadow: COLORS.shadowTile,
        borderRadius: 6,
        display: "flex",
        flexDirection: "column",
        opacity: 0,
        animation: "fadeUp 0.6s ease-out forwards",
        animationDelay: `${index * 0.08}s`,
      }}
    >
      {/* The tile's own content is the expand/collapse control: a div with
           button semantics, since a <button> can't hold this layout. The
           chart below it is outside, so using the chart never closes it. */}
      <div
        className={onToggle ? "tile-head tile-head-toggle" : "tile-head"}
        role={onToggle ? "button" : undefined}
        tabIndex={onToggle ? 0 : undefined}
        aria-expanded={onToggle ? open : undefined}
        aria-label={onToggle ? `${name}: ${open ? "hide" : "show"} price chart` : undefined}
        onClick={onToggle}
        onKeyDown={
          onToggle
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onToggle();
                }
              }
            : undefined
        }
      >
        {/* top row: ticker + freshness/updated */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "2px 10px",
            fontSize: 11,
            letterSpacing: "0.12em",
          }}
        >
          <div style={{ color: COLORS.textDim }}>
            <span style={{ color: COLORS.text }}>{ticker}</span>
            <span style={{ color: COLORS.faint, margin: "0 8px" }}>·</span>
            <span>{name}</span>
          </div>
          <div
            style={{
              color: live ? COLORS.accentText : COLORS.muted,
              fontSize: 10,
              letterSpacing: "0.18em",
            }}
          >
            {live ? (
              <>
                <LiveDot />
                LIVE
              </>
            ) : (
              (closeTag ?? "DLY 15m")
            )}
            {lastUpdate ? (
              <span style={{ color: COLORS.muted }}>
                {" · UPD "}
                {fmtTime(lastUpdate)}
              </span>
            ) : null}
            {onToggle ? (
              <span className="tile-chevron" aria-hidden="true">
                {open ? "▴" : "▾"}
              </span>
            ) : null}
          </div>
        </div>

        {/* sublabel */}
        <div
          style={{
            fontFamily: FONTS.display,
            fontStyle: "italic",
            fontSize: 13,
            lineHeight: 1.25,
            color: COLORS.textDim,
          }}
        >
          {sublabel}
        </div>

        {/* price */}
        <div
          style={{
            fontSize: 30,
            fontWeight: 300,
            letterSpacing: "-0.01em",
            color: error ? COLORS.down : COLORS.text,
            lineHeight: 1.05,
            minHeight: 32,
          }}
        >
          {error ? "fetch failed" : loading || priceStr == null ? "…" : priceStr}
        </div>

        {/* change + sparkline */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            marginTop: "auto",
          }}
        >
          <div
            style={{
              color: changeColor,
              fontSize: 13,
              display: "flex",
              alignItems: "center",
              gap: 8,
              visibility: hasChange ? "visible" : "hidden",
            }}
          >
            <span>{arrow}</span>
            <span>{fmtChg(change, changeDecimals)}</span>
            <span style={{ color: COLORS.textDim }}>{fmtPct(changePct)}</span>
          </div>
          <div>
            {history && history.length >= 2 ? (
              <Sparkline data={history} color={changeColor} />
            ) : (
              <div style={{ width: 140, height: 26 }} />
            )}
          </div>
        </div>
      </div>
      {open ? children : null}
    </div>
  );
}
