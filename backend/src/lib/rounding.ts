const TIE_TOLERANCE = 1e-6;

export function roundHalfEven(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  const lower = Math.floor(scaled);
  const isTie = Math.abs(scaled - lower - 0.5) < TIE_TOLERANCE;
  const rounded = isTie ? lower + Math.abs(lower % 2) : Math.round(scaled);
  return rounded / factor;
}

export function priceDecimals(symbol: string): number {
  return symbol.includes("/") ? 4 : 2;
}
