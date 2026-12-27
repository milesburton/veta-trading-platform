import { logger } from "#veta/logger";
import { isDeskOpen } from "./desk-calendar.ts";

// While its desk is closed a synthetic trader sleeps until the next open instead of waking
// to skip ticks, and stops fetching prices and refreshing its login token.

const STEP_MS = 5 * 60_000;
const HORIZON_MS = 5 * 24 * 60 * 60_000;
// Recheck at least hourly so a calendar change or a clock jump is picked up.
export const MAX_PAUSE_MS = 60 * 60_000;

type IsOpen = (desk: string | undefined, now: Date) => boolean;

export function msUntilDeskOpens(desk: string | undefined, now: Date, isOpen: IsOpen): number {
  for (let offset = 0; offset < HORIZON_MS; offset += STEP_MS) {
    if (isOpen(desk, new Date(now.getTime() + offset))) return offset;
  }
  return HORIZON_MS;
}

export interface MarketGateOptions {
  readonly desk: string | undefined;
  readonly ignoreHours?: boolean;
  readonly isOpen?: IsOpen;
  readonly onResume?: () => void;
}

export interface MarketGate {
  /** 0 when the desk is open, otherwise how long to sleep before checking again. */
  check(now: Date): number;
  readonly paused: boolean;
}

export function createMarketGate(options: MarketGateOptions): MarketGate {
  const isOpen: IsOpen = options.ignoreHours ? () => true : (options.isOpen ?? isDeskOpen);
  let paused = false;

  const pause = (now: Date, untilOpen: number): number => {
    if (!paused) {
      logger.info("synthetic-trader: desk closed, pausing", {
        desk: options.desk,
        opensAt: new Date(now.getTime() + untilOpen).toISOString(),
      });
    }
    paused = true;
    return Math.min(untilOpen, MAX_PAUSE_MS);
  };

  const resume = (): number => {
    if (paused) {
      logger.info("synthetic-trader: desk open, resuming", { desk: options.desk });
      paused = false;
      options.onResume?.();
    }
    return 0;
  };

  return {
    check(now) {
      const untilOpen = msUntilDeskOpens(options.desk, now, isOpen);
      return untilOpen === 0 ? resume() : pause(now, untilOpen);
    },
    get paused() {
      return paused;
    },
  };
}
