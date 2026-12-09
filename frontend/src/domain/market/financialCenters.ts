import type { MarketClosure } from "@veta/frontend/types/marketCalendar.ts";

export interface FinancialCenter {
  id: string;
  label: string;
  timezone: string;
  openHour: number;
  openMinute: number;
  closeHour: number;
  closeMinute: number;
  /** Market calendar venue whose holidays apply; none means holidays are not tracked. */
  venueId?: string;
  lunch?: { start: string; end: string };
}

export type CenterStatus = "open" | "closed" | "lunch" | "holiday";

export interface CenterSession {
  status: CenterStatus;
  note?: string;
}

export const FINANCIAL_CENTERS: FinancialCenter[] = [
  {
    id: "NYC",
    venueId: "XNAS",
    label: "New York",
    timezone: "America/New_York",
    openHour: 9,
    openMinute: 30,
    closeHour: 16,
    closeMinute: 0,
  },
  {
    id: "LON",
    venueId: "XLON",
    label: "London",
    timezone: "Europe/London",
    openHour: 8,
    openMinute: 0,
    closeHour: 16,
    closeMinute: 30,
  },
  {
    id: "FRA",
    venueId: "XETR",
    label: "Frankfurt",
    timezone: "Europe/Berlin",
    openHour: 9,
    openMinute: 0,
    closeHour: 17,
    closeMinute: 30,
  },
  {
    id: "HKG",
    label: "Hong Kong",
    timezone: "Asia/Hong_Kong",
    openHour: 9,
    openMinute: 30,
    closeHour: 16,
    closeMinute: 0,
    lunch: { start: "12:00", end: "13:00" },
  },
  {
    id: "TYO",
    venueId: "XTKS",
    label: "Tokyo",
    timezone: "Asia/Tokyo",
    openHour: 9,
    openMinute: 0,
    closeHour: 15,
    closeMinute: 30,
    lunch: { start: "11:30", end: "12:30" },
  },
  {
    id: "SYD",
    label: "Sydney",
    timezone: "Australia/Sydney",
    openHour: 10,
    openMinute: 0,
    closeHour: 16,
    closeMinute: 0,
  },
];

function minutesInTimezone(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function dateInTimezone(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function centerSession(
  center: FinancialCenter,
  now: Date,
  closures: readonly MarketClosure[] = []
): CenterSession {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: center.timezone,
    weekday: "short",
  }).format(now);
  if (day === "Sat" || day === "Sun") return { status: "closed" };

  const today = dateInTimezone(now, center.timezone);
  const closure = closures.find((c) => c.date === today);
  if (closure && !closure.closesAt) return { status: "holiday", note: closure.name };

  const nowMinutes = minutesInTimezone(now, center.timezone);
  const openMinutes = center.openHour * 60 + center.openMinute;
  const closeMinutes = closure?.closesAt
    ? hhmmToMinutes(closure.closesAt)
    : center.closeHour * 60 + center.closeMinute;
  const earlyNote = closure?.closesAt ? `${closure.name}, closes ${closure.closesAt}` : undefined;
  if (nowMinutes < openMinutes || nowMinutes >= closeMinutes) {
    return earlyNote ? { status: "closed", note: earlyNote } : { status: "closed" };
  }
  if (
    center.lunch &&
    nowMinutes >= hhmmToMinutes(center.lunch.start) &&
    nowMinutes < hhmmToMinutes(center.lunch.end)
  ) {
    return { status: "lunch", note: `Lunch break until ${center.lunch.end}` };
  }
  return earlyNote ? { status: "open", note: earlyNote } : { status: "open" };
}

export function isCenterOpen(
  center: FinancialCenter,
  now: Date,
  closures: readonly MarketClosure[] = []
): boolean {
  return centerSession(center, now, closures).status === "open";
}

export function formatCenterTime(center: FinancialCenter, now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: center.timezone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now);
}

export function formatCenterDate(center: FinancialCenter, now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: center.timezone,
    weekday: "short",
    day: "2-digit",
    month: "short",
  }).format(now);
}
