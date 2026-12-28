import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import { candlesRequested } from "@veta/frontend/store/marketSlice.ts";
import { useEffect } from "react";

/** A symbol's candle history, asking the gateway middleware to fetch it the first time it is shown. */
export function useCandleHistory(symbol: string | null) {
  const dispatch = useAppDispatch();
  const candles = useAppSelector((s) => (symbol ? s.market.candleHistory[symbol] : undefined));
  const ready = useAppSelector((s) => (symbol ? s.market.candlesReady[symbol] === true : false));
  useEffect(() => {
    if (symbol && !ready) dispatch(candlesRequested(symbol));
  }, [symbol, ready, dispatch]);
  return { candles, ready };
}
