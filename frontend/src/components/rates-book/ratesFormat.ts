import type { ProductMark } from "@veta/frontend/types/ratesBook.ts";

/** Whole currency units with grouping, e.g. -1,234,567 */
export const money = (n: number): string =>
  Math.round(n).toLocaleString("en-GB", { maximumFractionDigits: 0 });

const PREMIUM: Record<ProductMark["premiumUnit"], (p: number) => string> = {
  bp: (p) => `${p.toFixed(2)}bp`,
  per100: (p) => p.toFixed(3),
  rate: (p) => `${(p * 100).toFixed(3)}% par`,
};

export const premium = (p: number, unit: ProductMark["premiumUnit"]): string => PREMIUM[unit](p);

export const signClass = (n: number): string =>
  n > 0 ? "text-emerald-400" : n < 0 ? "text-red-400" : "text-muted";

export const errorText = (error: unknown): string => {
  const data = (error as { data?: { error?: string } } | undefined)?.data;
  return data?.error ?? "Request failed, check the rfq and analytics services.";
};

export const INPUT =
  "rounded border border-divider bg-panel px-2 py-1 text-xs focus:border-blue-500 focus:outline-none";
export const OFF_BUTTON = "bg-panel text-muted hover:text-default";
