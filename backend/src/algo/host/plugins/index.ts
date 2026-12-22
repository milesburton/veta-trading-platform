import type { PluginStrategy } from "#veta/primitives";
import type { AlgoPlugin } from "../plugin.ts";
import { adaptivePlugin } from "./adaptive.ts";
import { breakoutPlugin } from "./breakout.ts";
import { closePlugin } from "./close.ts";
import { eventDrivenPlugin } from "./event-driven.ts";
import { ladderPlugin } from "./ladder.ts";
import { liquiditySeekingPlugin } from "./liquidity-seeking.ts";
import { meanReversionPlugin } from "./mean-reversion.ts";
import { openPlugin } from "./open.ts";
import { pegPlugin } from "./peg.ts";
import { sentimentPlugin } from "./sentiment.ts";
import { stopPlugin } from "./stop.ts";
import { trailingStopPlugin } from "./trailing-stop.ts";
import { vwapReversionPlugin } from "./vwap-reversion.ts";

/** Every plugin the host runs. Typed by strategy, so a missing plugin fails to compile. */
export const PLUGINS: Readonly<Record<PluginStrategy, AlgoPlugin<unknown>>> = {
  PEG: pegPlugin as AlgoPlugin<unknown>,
  STOP: stopPlugin as AlgoPlugin<unknown>,
  TRAILING_STOP: trailingStopPlugin as AlgoPlugin<unknown>,
  ADAPTIVE: adaptivePlugin as AlgoPlugin<unknown>,
  CLOSE: closePlugin as AlgoPlugin<unknown>,
  OPEN: openPlugin as AlgoPlugin<unknown>,
  LIQUIDITY_SEEKING: liquiditySeekingPlugin as AlgoPlugin<unknown>,
  LADDER: ladderPlugin as AlgoPlugin<unknown>,
  MEAN_REVERSION: meanReversionPlugin as AlgoPlugin<unknown>,
  BREAKOUT: breakoutPlugin as AlgoPlugin<unknown>,
  VWAP_REVERSION: vwapReversionPlugin as AlgoPlugin<unknown>,
  EVENT_DRIVEN: eventDrivenPlugin as AlgoPlugin<unknown>,
  SENTIMENT: sentimentPlugin as AlgoPlugin<unknown>,
};
