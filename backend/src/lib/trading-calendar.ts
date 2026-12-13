import type { Strategy } from "#veta/primitives";

export type MarketPhase =
  | "PRE_OPEN"
  | "OPENING_AUCTION"
  | "CONTINUOUS"
  | "CLOSING_AUCTION"
  | "HALTED"
  | "CLOSED"
  | "PRE_MARKET"
  | "AFTER_HOURS";

export interface SessionState {
  phase: MarketPhase;
  allowsOrderEntry: boolean;
  allowsAmend: boolean;
  allowsCancel: boolean;
  supportedStrategies: Strategy[];
  phaseLabel: string;
  nextTransitionAt?: number;
}

const ALL_STRATEGIES: Strategy[] = [
  "LIMIT",
  "TWAP",
  "POV",
  "VWAP",
  "ICEBERG",
  "SNIPER",
  "ARRIVAL_PRICE",
  "IS",
  "MOMENTUM",
];

const AUCTION_STRATEGIES: Strategy[] = ["LIMIT"];

export function resolveSession(phase: MarketPhase, nextTransitionAt?: number): SessionState {
  switch (phase) {
    case "PRE_OPEN":
      return {
        phase,
        allowsOrderEntry: true,
        allowsAmend: true,
        allowsCancel: true,
        supportedStrategies: AUCTION_STRATEGIES,
        phaseLabel: "Pre-Open",
        nextTransitionAt,
      };
    case "OPENING_AUCTION":
      return {
        phase,
        allowsOrderEntry: true,
        allowsAmend: true,
        allowsCancel: true,
        supportedStrategies: AUCTION_STRATEGIES,
        phaseLabel: "Opening Auction",
        nextTransitionAt,
      };
    case "CONTINUOUS":
      return {
        phase,
        allowsOrderEntry: true,
        allowsAmend: true,
        allowsCancel: true,
        supportedStrategies: ALL_STRATEGIES,
        phaseLabel: "Continuous Trading",
        nextTransitionAt,
      };
    case "CLOSING_AUCTION":
      return {
        phase,
        allowsOrderEntry: true,
        allowsAmend: false,
        allowsCancel: true,
        supportedStrategies: AUCTION_STRATEGIES,
        phaseLabel: "Closing Auction",
        nextTransitionAt,
      };
    case "HALTED":
      return {
        phase,
        allowsOrderEntry: false,
        allowsAmend: false,
        allowsCancel: true,
        supportedStrategies: [],
        phaseLabel: "Trading Halted",
        nextTransitionAt,
      };
    case "CLOSED":
      return {
        phase,
        allowsOrderEntry: false,
        allowsAmend: false,
        allowsCancel: false,
        supportedStrategies: [],
        phaseLabel: "Market Closed",
        nextTransitionAt,
      };
    case "PRE_MARKET":
      return {
        phase,
        allowsOrderEntry: true,
        allowsAmend: false,
        allowsCancel: true,
        supportedStrategies: AUCTION_STRATEGIES,
        phaseLabel: "Pre-Market",
        nextTransitionAt,
      };
    case "AFTER_HOURS":
      return {
        phase,
        allowsOrderEntry: true,
        allowsAmend: false,
        allowsCancel: true,
        supportedStrategies: AUCTION_STRATEGIES,
        phaseLabel: "After Hours",
        nextTransitionAt,
      };
  }
}

export interface MarketHours {
  preOpenMinutes: number;
  openingAuctionMinutes: number;
  continuousMinutes: number;
  closingAuctionMinutes: number;
  postCloseMinutes: number;
}

export interface ExtendedHours {
  preMarketMinutes: number;
  afterHoursMinutes: number;
}

export interface MarketClosure {
  readonly date: string;
  readonly name: string;
  readonly closesAt?: string;
}

export interface TradingCalendar {
  exchangeMic: string;
  timezone: string;
  openHour: number;
  openMinute: number;
  hours: MarketHours;
  holidays: string[];
  earlyCloses: Record<string, { closingAuctionStartMinute: number }>;
  /**
   * Intraday halts that recur every trading day (e.g. a lunch break or a
   * daily maintenance window). Distinct from earlyCloses (a one-off date
   * where the session ends sooner) and holidays (the whole day is closed).
   */
  dailyBreaks?: { startMinute: number; endMinute: number }[];
  tradeDateRollsAtOpen?: boolean;
  extendedHours?: ExtendedHours;
  closures?: readonly MarketClosure[];
}

export function withClosures(
  base: Omit<TradingCalendar, "holidays" | "earlyCloses" | "closures">,
  closures: readonly MarketClosure[]
): TradingCalendar {
  const openAt = base.openHour * 60 + base.openMinute;
  const closingAuctionStartMinute = (closesAt: string) => {
    const [hour, minute] = closesAt.split(":").map(Number);
    const sinceOpen = (hour * 60 + minute - openAt + 24 * 60) % (24 * 60);
    return sinceOpen - base.hours.closingAuctionMinutes;
  };
  return {
    ...base,
    closures,
    holidays: closures.filter((c) => !c.closesAt).map((c) => c.date),
    earlyCloses: Object.fromEntries(
      closures.flatMap((c) =>
        c.closesAt
          ? [[c.date, { closingAuctionStartMinute: closingAuctionStartMinute(c.closesAt) }]]
          : []
      )
    ),
  };
}

export interface SessionScheduleEntry {
  phase: MarketPhase;
  startMinute: number;
  endMinute: number;
}

export function buildSessionSchedule(
  calendar: TradingCalendar,
  date?: string
): SessionScheduleEntry[] {
  const { hours } = calendar;
  const earlyClose = date ? calendar.earlyCloses[date] : undefined;

  let minute = 0;
  const schedule: SessionScheduleEntry[] = [];

  schedule.push({
    phase: "PRE_OPEN",
    startMinute: minute,
    endMinute: minute + hours.preOpenMinutes,
  });
  minute += hours.preOpenMinutes;

  schedule.push({
    phase: "OPENING_AUCTION",
    startMinute: minute,
    endMinute: minute + hours.openingAuctionMinutes,
  });
  minute += hours.openingAuctionMinutes;

  const continuousEnd = earlyClose
    ? earlyClose.closingAuctionStartMinute
    : minute + hours.continuousMinutes;
  schedule.push({
    phase: "CONTINUOUS",
    startMinute: minute,
    endMinute: continuousEnd,
  });
  minute = continuousEnd;

  schedule.push({
    phase: "CLOSING_AUCTION",
    startMinute: minute,
    endMinute: minute + hours.closingAuctionMinutes,
  });
  minute += hours.closingAuctionMinutes;

  schedule.push({
    phase: "CLOSED",
    startMinute: minute,
    endMinute: minute + hours.postCloseMinutes,
  });

  return schedule;
}

export function resolvePhaseFromMinute(
  schedule: SessionScheduleEntry[],
  marketMinute: number,
  dailyBreaks?: TradingCalendar["dailyBreaks"]
): MarketPhase {
  if (dailyBreaks) {
    for (const b of dailyBreaks) {
      if (marketMinute >= b.startMinute && marketMinute < b.endMinute) {
        return "HALTED";
      }
    }
  }
  for (const entry of schedule) {
    if (marketMinute >= entry.startMinute && marketMinute < entry.endMinute) {
      return entry.phase;
    }
  }
  return "CLOSED";
}

function dateStringInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function minutesSinceOpenInTimezone(
  date: Date,
  timezone: string,
  openHour: number,
  openMinute: number
): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const minutesSinceMidnight = hour * 60 + minute;
  const openAt = openHour * 60 + openMinute;
  const delta = minutesSinceMidnight - openAt;
  return delta < 0 ? delta + 24 * 60 : delta;
}

function isWeekendInTimezone(date: Date, timezone: string): boolean {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
  }).format(date);
  return weekday === "Sat" || weekday === "Sun";
}

function tradeDateInstant(calendar: TradingCalendar, now: Date): Date {
  if (!calendar.tradeDateRollsAtOpen) return now;
  const minutesToMidnight = 24 * 60 - (calendar.openHour * 60 + calendar.openMinute);
  return new Date(now.getTime() + minutesToMidnight * 60_000);
}

const MINUTES_PER_DAY = 24 * 60;

export function resolveExtendedPhase(
  calendar: TradingCalendar,
  schedule: SessionScheduleEntry[],
  marketMinute: number
): MarketPhase {
  const extended = calendar.extendedHours;
  if (!extended) return "CLOSED";
  const close = schedule[schedule.length - 1].endMinute;
  if (marketMinute >= close && marketMinute < close + extended.afterHoursMinutes) {
    return "AFTER_HOURS";
  }
  if (marketMinute >= MINUTES_PER_DAY - extended.preMarketMinutes) return "PRE_MARKET";
  return "CLOSED";
}

export function resolveTradeDate(
  calendar: TradingCalendar,
  now: Date
): { dateStr: string; weekend: boolean; holiday: boolean } {
  const tradeDate = tradeDateInstant(calendar, now);
  const dateStr = dateStringInTimezone(tradeDate, calendar.timezone);
  return {
    dateStr,
    weekend: isWeekendInTimezone(tradeDate, calendar.timezone),
    holiday: calendar.holidays.includes(dateStr),
  };
}

export function resolveCurrentSession(calendar: TradingCalendar, now: Date): SessionState {
  const { dateStr, weekend, holiday } = resolveTradeDate(calendar, now);
  const marketMinute = minutesSinceOpenInTimezone(
    now,
    calendar.timezone,
    calendar.openHour,
    calendar.openMinute
  );
  const schedule = buildSessionSchedule(calendar, dateStr);
  if (weekend || holiday) return resolveSession("CLOSED");
  const phase = resolvePhaseFromMinute(schedule, marketMinute, calendar.dailyBreaks);
  return resolveSession(
    phase === "CLOSED" ? resolveExtendedPhase(calendar, schedule, marketMinute) : phase
  );
}

export function isHoliday(calendar: TradingCalendar, dateStr: string): boolean {
  return calendar.holidays.includes(dateStr);
}

export function isEarlyClose(calendar: TradingCalendar, dateStr: string): boolean {
  return dateStr in calendar.earlyCloses;
}

export function totalTradingMinutes(calendar: TradingCalendar, date?: string): number {
  const schedule = buildSessionSchedule(calendar, date);
  const last = schedule[schedule.length - 1];
  return last.endMinute;
}
