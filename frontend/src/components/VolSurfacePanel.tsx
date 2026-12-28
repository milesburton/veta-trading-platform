import { useHoverCard } from "@veta/frontend/hooks/useHoverCard.ts";
import { useLinkedSymbol } from "@veta/frontend/hooks/useLinkedSymbol.ts";
import { useGetVolSurfaceQuery } from "@veta/frontend/store/analyticsApi.ts";
import { useAppDispatch } from "@veta/frontend/store/hooks.ts";
import { setOptionPrefill } from "@veta/frontend/store/uiSlice.ts";
import type { VolSurfacePoint } from "@veta/frontend/types/analytics.ts";
import { type Rgb, readableTextOn, rgbCss } from "@veta/frontend/utils/contrast.ts";
import { useRef } from "react";

const MONEYNESS_LABELS: Record<number, string> = {
  0.7: "70%",
  0.775: "77.5%",
  0.85: "85%",
  0.925: "92.5%",
  1.0: "ATM",
  1.075: "107.5%",
  1.15: "115%",
  1.225: "122.5%",
  1.3: "130%",
};

const EXPIRY_LABELS = ["7d", "14d", "30d", "60d", "90d"];

const VOL_LOW: Rgb = [59, 130, 246];
const VOL_MID: Rgb = [156, 163, 175];
const VOL_HIGH: Rgb = [239, 68, 68];

const mix = (from: Rgb, to: Rgb, s: number): Rgb => [
  Math.round(from[0] + s * (to[0] - from[0])),
  Math.round(from[1] + s * (to[1] - from[1])),
  Math.round(from[2] + s * (to[2] - from[2])),
];

function volToRgb(vol: number, minVol: number, maxVol: number): Rgb {
  const range = Math.max(0.001, maxVol - minVol);
  const t = Math.max(0, Math.min(1, (vol - minVol) / range));
  return t < 0.5 ? mix(VOL_LOW, VOL_MID, t * 2) : mix(VOL_MID, VOL_HIGH, (t - 0.5) * 2);
}

const DEFAULT_SYMBOLS = ["AAPL", "MSFT", "NVDA", "TSLA", "SPY", "QQQ", "AMZN", "GOOGL"];

interface TooltipState {
  point: VolSurfacePoint;
  x: number;
  y: number;
}

const isVolSymbol = (s: string): boolean => DEFAULT_SYMBOLS.includes(s);

export function VolSurfacePanel() {
  const symbol = useLinkedSymbol("AAPL", isVolSymbol);
  const dispatch = useAppDispatch();

  const { data, isFetching, isError } = useGetVolSurfaceQuery(symbol.value, {
    skip: !symbol.value,
    pollingInterval: 60_000,
  });

  const { card: tooltip, ...hover } = useHoverCard<TooltipState>();
  const containerRef = useRef<HTMLDivElement>(null);

  const vols = data?.surface.map((p) => p.impliedVol) ?? [];
  const minVol = vols.length ? Math.min(...vols) : 0;
  const maxVol = vols.length ? Math.max(...vols) : 1;

  const surfaceMap = new Map<string, Map<number, VolSurfacePoint>>();
  for (const point of data?.surface ?? []) {
    if (!surfaceMap.has(point.expiryLabel)) {
      surfaceMap.set(point.expiryLabel, new Map());
    }
    // oxlint-disable-next-line typescript/no-non-null-assertion -- we just set the key above
    surfaceMap.get(point.expiryLabel)!.set(point.moneyness, point);
  }

  const moneynesses = data?.moneynesses ?? [];

  function handleCellClick(point: VolSurfacePoint) {
    dispatch(setOptionPrefill({ strike: point.strike, expirySecs: point.expirySecs }));
  }

  function showCardAt(point: VolSurfacePoint, clientX: number, clientY: number) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      hover.show({ point, x: clientX - rect.left, y: clientY - rect.top });
    }
  }

  function showCellCard(point: VolSurfacePoint, cell: HTMLElement) {
    const box = cell.getBoundingClientRect();
    showCardAt(point, box.left, box.bottom);
  }

  return (
    <div
      ref={containerRef}
      className="relative flex h-full flex-col gap-2 overflow-hidden p-3 text-xs text-primary"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-secondary">Vol Surface · Smile + Term Structure</span>
        <div className="flex items-center gap-2">
          {isFetching && <span className="text-[10px] text-muted">refreshing…</span>}
          <select
            aria-label="Symbol"
            className="rounded border border-divider bg-panel px-2 py-0.5 text-xs focus:border-blue-500 focus:outline-none"
            value={symbol.value}
            onChange={(e) => {
              symbol.value = e.target.value;
            }}
          >
            {DEFAULT_SYMBOLS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {data && (
        <div className="flex items-center gap-3 text-[10px] text-label">
          <span>
            Spot: <span className="text-primary">${data.spotPrice.toFixed(2)}</span>
          </span>
          <span>
            ATM Vol:{" "}
            <span className="text-yellow-300">{(data.atTheMoneyVol * 100).toFixed(1)}%</span>
          </span>
          <span>
            Surface: <span className="text-default">{data.surface.length} points</span>
          </span>
          <span className="ml-auto text-[9px] text-subtle">
            click cell → pre-fills Option Pricing
          </span>
        </div>
      )}

      {isError && <p className="py-4 text-center text-red-400">Failed to load vol surface.</p>}

      {!data && !isError && !isFetching && <p className="py-4 text-center text-muted">Loading…</p>}

      {data && moneynesses.length > 0 && (
        <div className="flex-1 min-h-0 overflow-auto">
          <div className="min-w-85">
            <div className="mb-1 grid grid-cols-vol-surface gap-0.5">
              <div />
              {EXPIRY_LABELS.map((exp) => (
                <div key={exp} className="text-center text-[9px] font-medium text-label">
                  {exp}
                </div>
              ))}
            </div>

            {[...moneynesses].reverse().map((mn) => (
              <div key={mn} className="mb-0.5 grid grid-cols-vol-surface gap-0.5">
                <div className="flex items-center justify-end pr-1 text-[9px] text-label">
                  {MONEYNESS_LABELS[mn] ?? `${(mn * 100).toFixed(1)}%`}
                </div>
                {EXPIRY_LABELS.map((exp) => {
                  const point = surfaceMap.get(exp)?.get(mn);
                  if (!point) {
                    return <div key={exp} className="h-7 rounded bg-panel" />;
                  }
                  const fill = volToRgb(point.impliedVol, minVol, maxVol);
                  return (
                    <button
                      key={exp}
                      type="button"
                      className={`h-7 rounded text-center text-[9px] font-mono font-semibold transition-all hover:ring-1 hover:ring-white/50`}
                      style={{ backgroundColor: rgbCss(fill), color: readableTextOn(fill) }}
                      onClick={() => handleCellClick(point)}
                      onMouseEnter={(e) => showCardAt(point, e.clientX, e.clientY)}
                      onMouseLeave={hover.hideSoon}
                      onFocus={(e) => showCellCard(point, e.currentTarget)}
                      onBlur={hover.hide}
                    >
                      {(point.impliedVol * 100).toFixed(1)}%
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {data && (
        <div className="flex items-center gap-2 text-[9px] text-muted">
          <span>{(minVol * 100).toFixed(1)}%</span>
          <div
            className="h-2 flex-1 rounded"
            style={{
              background:
                "linear-gradient(to right, rgb(59,130,246), rgb(156,163,175), rgb(239,68,68))",
            }}
          />
          <span>{(maxVol * 100).toFixed(1)}%</span>
        </div>
      )}

      {tooltip.value && (
        <div
          {...hover.cardProps}
          className="absolute z-50 rounded border border-subtle bg-surface p-2 text-[10px] shadow-xl"
          style={{
            left: Math.min(tooltip.value.x + 12, (containerRef.current?.clientWidth ?? 300) - 180),
            top: Math.min(tooltip.value.y + 8, (containerRef.current?.clientHeight ?? 300) - 100),
          }}
        >
          <p className="font-semibold text-white">
            Strike: ${tooltip.value.point.strike.toFixed(2)}
          </p>
          <p className="text-default">Expiry: {tooltip.value.point.expiryLabel}</p>
          <p className="text-yellow-300">
            Implied Vol: {(tooltip.value.point.impliedVol * 100).toFixed(2)}%
          </p>
          <p className="text-label">
            Moneyness: {(tooltip.value.point.moneyness * 100).toFixed(1)}%
            {tooltip.value.point.moneyness === 1.0 ? " (ATM)" : ""}
          </p>
          <p className="mt-1 text-blue-400 text-[9px]">Click → pre-fill Option Pricing</p>
        </div>
      )}
    </div>
  );
}
