import { type TradingCalendar, withClosures } from "#veta/trading-calendar";
import {
  COMMODITY_CLOSURES,
  EURONEXT_CLOSURES,
  LONDON_CLOSURES,
  TOKYO_CLOSURES,
  US_BOND_CLOSURES,
  US_EQUITY_CLOSURES,
  XETRA_CLOSURES,
} from "./market-closures.ts";

export const US_EQUITY_CALENDAR = withClosures(
  {
    exchangeMic: "XNAS",
    timezone: "America/New_York",
    openHour: 9,
    openMinute: 30,
    hours: {
      preOpenMinutes: 5,
      openingAuctionMinutes: 5,
      continuousMinutes: 370,
      closingAuctionMinutes: 5,
      postCloseMinutes: 5,
    },
    extendedHours: {
      preMarketMinutes: 330,
      afterHoursMinutes: 240,
    },
  },
  US_EQUITY_CLOSURES
);

// SIFMA recommended bond-market closures, deliberately diverges from the
// equity calendar: Columbus Day and Veterans Day are bond-market holidays
// but NOT equity holidays, so this cannot be derived from US_EQUITY_CALENDAR.
export const SIFMA_BOND_CALENDAR = withClosures(
  {
    exchangeMic: "SIFMA",
    timezone: "America/New_York",
    openHour: 8,
    openMinute: 0,
    hours: {
      preOpenMinutes: 0,
      openingAuctionMinutes: 0,
      continuousMinutes: 540, // 08:00-17:00 ET
      closingAuctionMinutes: 0,
      postCloseMinutes: 0,
    },
  },
  US_BOND_CLOSURES
);

// CME/NYMEX-style near-24h trading with a daily maintenance break
// (16:00-17:00 CT). Distinct, shorter holiday list than equity, CME does
// not observe MLK Day, Presidents Day, or Columbus Day as full closures.
export const COMMODITY_CALENDAR = withClosures(
  {
    exchangeMic: "XCME",
    timezone: "America/Chicago",
    openHour: 17,
    openMinute: 0,
    hours: {
      preOpenMinutes: 0,
      openingAuctionMinutes: 0,
      continuousMinutes: 1439, // effectively the full day around the daily break
      closingAuctionMinutes: 0,
      postCloseMinutes: 1,
    },
    dailyBreaks: [{ startMinute: 1380, endMinute: 1439 }], // 16:00-17:00 CT
    tradeDateRollsAtOpen: true,
  },
  COMMODITY_CLOSURES
);

// FX trades ~24/5 with no single exchange calendar. Sun 22:00 UTC through
// Fri 22:00 UTC, modeled as continuous with reduced-liquidity windows
// (thin trading, not a full closure) around Christmas/New Year rather than
// a hard halt, since real FX venues stay technically open through the
// holiday period at much lower volume.
export const FX_CALENDAR: TradingCalendar = {
  exchangeMic: "FX",
  timezone: "UTC",
  openHour: 22,
  openMinute: 0,
  hours: {
    preOpenMinutes: 0,
    openingAuctionMinutes: 0,
    continuousMinutes: 6960, // Sun 22:00 UTC -> Fri 22:00 UTC, in minutes
    closingAuctionMinutes: 0,
    postCloseMinutes: 1440, // Fri 22:00 UTC -> Sun 22:00 UTC weekend close
  },
  holidays: [],
  earlyCloses: {},
  tradeDateRollsAtOpen: true,
};

// Dates where FX is nominally open (order entry still allowed, real FX
// venues don't close for these) but liquidity is materially thinner around
// Christmas/New Year. Deliberately NOT modeled as a TradingCalendar halt,
// these aren't closures, so checkMarketHours must not reject orders on
// these dates. Consuming code that cares about liquidity (not just
// open/closed) should check this set directly.
export const FX_REDUCED_LIQUIDITY_DATES = new Set([
  "2026-01-01",
  "2026-12-24",
  "2026-12-25",
  "2027-01-01",
  "2027-12-24",
  "2027-12-25",
]);

const XLON_CALENDAR = withClosures(
  {
    exchangeMic: "XLON",
    timezone: "Europe/London",
    openHour: 8,
    openMinute: 0,
    hours: {
      preOpenMinutes: 0,
      openingAuctionMinutes: 5,
      continuousMinutes: 505, // 08:00-16:30
      closingAuctionMinutes: 5,
      postCloseMinutes: 5,
    },
  },
  LONDON_CLOSURES
);

const EURONEXT_CALENDAR = withClosures(
  {
    exchangeMic: "XPAR", // also covers XAMS, same trading calendar
    timezone: "Europe/Paris",
    openHour: 9,
    openMinute: 0,
    hours: {
      preOpenMinutes: 0,
      openingAuctionMinutes: 0,
      continuousMinutes: 510, // 09:00-17:30 CET
      closingAuctionMinutes: 0,
      postCloseMinutes: 0,
    },
  },
  EURONEXT_CLOSURES
);

const XETR_CALENDAR = withClosures(
  {
    exchangeMic: "XETR",
    timezone: "Europe/Berlin",
    openHour: 9,
    openMinute: 0,
    hours: {
      preOpenMinutes: 0,
      openingAuctionMinutes: 0,
      continuousMinutes: 510, // 09:00-17:30 CET
      closingAuctionMinutes: 0,
      postCloseMinutes: 0,
    },
  },
  XETRA_CLOSURES
);

// Tokyo Stock Exchange, 09:00-11:30 morning session, lunch break
// 11:30-12:30, 12:30-15:30 afternoon session (15:30 since 5 Nov 2024). The lunch break is modeled
// via dailyBreaks rather than a shorter continuousMinutes window, since it
// recurs every trading day rather than being a one-off early close.
export const XTKS_CALENDAR = withClosures(
  {
    exchangeMic: "XTKS",
    timezone: "Asia/Tokyo",
    openHour: 9,
    openMinute: 0,
    hours: {
      preOpenMinutes: 0,
      openingAuctionMinutes: 0,
      continuousMinutes: 390, // 09:00-15:30 spanning both sessions; lunch carved out below
      closingAuctionMinutes: 0,
      postCloseMinutes: 0,
    },
    dailyBreaks: [{ startMinute: 150, endMinute: 210 }], // 11:30-12:30 JST lunch break
  },
  TOKYO_CLOSURES
);

export const CALENDAR_VENUES: readonly { label: string; calendar: TradingCalendar }[] = [
  { label: "US equities (NYSE, Nasdaq)", calendar: US_EQUITY_CALENDAR },
  { label: "US bonds (SIFMA)", calendar: SIFMA_BOND_CALENDAR },
  { label: "Commodities (CME, NYMEX)", calendar: COMMODITY_CALENDAR },
  { label: "London", calendar: XLON_CALENDAR },
  { label: "Paris, Amsterdam", calendar: EURONEXT_CALENDAR },
  { label: "Frankfurt (Xetra)", calendar: XETR_CALENDAR },
  { label: "Tokyo", calendar: XTKS_CALENDAR },
];

export interface AssetCalendarKey {
  assetClass?: string;
  exchange?: string;
  instrumentType?: string;
}

const EXCHANGE_CALENDARS: Record<string, TradingCalendar> = {
  XNAS: US_EQUITY_CALENDAR,
  XNYS: US_EQUITY_CALENDAR,
  XCHI: US_EQUITY_CALENDAR,
  ARCX: US_EQUITY_CALENDAR,
  XCME: COMMODITY_CALENDAR,
  XNYM: COMMODITY_CALENDAR,
  XCBT: COMMODITY_CALENDAR,
  XLON: XLON_CALENDAR,
  XPAR: EURONEXT_CALENDAR,
  XAMS: EURONEXT_CALENDAR,
  XETR: XETR_CALENDAR,
  XTKS: XTKS_CALENDAR,
};

/**
 * Resolve the calendar that applies to a given order/instrument. Options
 * are gated by their underlying equity's calendar rather than a distinct
 * derivatives calendar, the platform doesn't model separate options-market
 * hours, so this deliberately reuses the exchange-based equity lookup.
 */
export function calendarForOrder(key: AssetCalendarKey): TradingCalendar {
  if (key.assetClass === "fx") return FX_CALENDAR;
  if (key.assetClass === "bond") return SIFMA_BOND_CALENDAR;
  if (key.assetClass === "commodity") return COMMODITY_CALENDAR;
  if (key.exchange && EXCHANGE_CALENDARS[key.exchange]) {
    return EXCHANGE_CALENDARS[key.exchange];
  }
  return US_EQUITY_CALENDAR;
}
