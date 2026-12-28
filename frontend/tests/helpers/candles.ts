/** One hour of one-minute candles ending now, as the gateway's candles route returns them. */
export function candleHistory(): string {
  const minute = 60_000;
  const start = Math.floor(Date.now() / minute) * minute - 60 * minute;
  const bars = Array.from({ length: 60 }, (_, i) => {
    const open = 400 + Math.sin(i / 5) * 4;
    return { time: start + i * minute, open, high: open + 1, low: open - 1, close: open + 0.5 };
  });
  return JSON.stringify(bars);
}
