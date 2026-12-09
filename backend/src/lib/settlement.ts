import { SIFMA_BOND_CALENDAR, US_EQUITY_CALENDAR } from "#veta/market-calendars";
import type { Desk } from "#veta/primitives";
import { isHoliday, resolveTradeDate } from "#veta/trading-calendar";

export type { Desk } from "#veta/primitives";

// US equities moved to T+1 on 28 May 2024.
const SETTLEMENT_DAYS: Record<Desk, number> = {
  equity: 1,
  fi: 1,
  derivatives: 1,
  fx: 2,
  commodities: 2,
};

function calendarForDesk(desk: Desk) {
  return desk === "fi" ? SIFMA_BOND_CALENDAR : US_EQUITY_CALENDAR;
}

const DAY_MS = 86_400_000;

export function isDesk(value: string): value is Desk {
  return Object.hasOwn(SETTLEMENT_DAYS, value);
}

// Counts from the trade date on the market's own calendar, so an evening
// trade in New York is not pushed a day later by the UTC date.
export function settlementDate(desk: Desk = "equity", fromMs = Date.now()): string {
  const days = SETTLEMENT_DAYS[desk];
  const calendar = calendarForDesk(desk);
  const tradeDate = resolveTradeDate(calendar, new Date(fromMs)).dateStr;
  let ms = Date.parse(`${tradeDate}T00:00:00Z`);
  let added = 0;
  while (added < days) {
    ms += DAY_MS;
    const d = new Date(ms);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !isHoliday(calendar, d.toISOString().slice(0, 10))) added++;
  }
  return new Date(ms).toISOString().slice(0, 10);
}
