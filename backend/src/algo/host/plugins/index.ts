import type { PluginStrategy } from "#veta/primitives";
import type { LegPlugin } from "../legs.ts";
import type { AlgoPlugin } from "../plugin.ts";
import type { QuotingPlugin } from "../quoting.ts";
import { adaptivePlugin } from "./adaptive.ts";
import { basketPlugin } from "./basket.ts";
import { bracketPlugin } from "./bracket.ts";
import { breakoutPlugin } from "./breakout.ts";
import { closePlugin } from "./close.ts";
import { eventDrivenPlugin } from "./event-driven.ts";
import { ladderPlugin } from "./ladder.ts";
import { liquiditySeekingPlugin } from "./liquidity-seeking.ts";
import { marketMakerPlugin } from "./market-maker.ts";
import { meanReversionPlugin } from "./mean-reversion.ts";
import { ocoPlugin } from "./oco.ts";
import { openPlugin } from "./open.ts";
import { pairsPlugin } from "./pairs.ts";
import { pegPlugin } from "./peg.ts";
import { sentimentPlugin } from "./sentiment.ts";
import { stopPlugin } from "./stop.ts";
import { trailingStopPlugin } from "./trailing-stop.ts";
import { vwapReversionPlugin } from "./vwap-reversion.ts";

/**
 * A slicing plugin (one child at a time), a quoting plugin (a bid and an ask, ADR 0020) or a
 * linked-leg plugin (several legs, ADR 0021).
 */
export type HostPlugin = AlgoPlugin<unknown> | QuotingPlugin<unknown> | LegPlugin<unknown>;

export const isQuotingPlugin = (plugin: HostPlugin): plugin is QuotingPlugin<unknown> =>
  "kind" in plugin && plugin.kind === "quoting";

export const isLegPlugin = (plugin: HostPlugin): plugin is LegPlugin<unknown> =>
  "kind" in plugin && plugin.kind === "legs";

/** Every plugin the host runs. Typed by strategy, so a missing plugin fails to compile. */
export const PLUGINS: Readonly<Record<PluginStrategy, HostPlugin>> = {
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
  MARKET_MAKER: marketMakerPlugin as QuotingPlugin<unknown>,
  BRACKET: bracketPlugin as LegPlugin<unknown>,
  OCO: ocoPlugin as LegPlugin<unknown>,
  PAIRS: pairsPlugin as LegPlugin<unknown>,
  BASKET: basketPlugin as LegPlugin<unknown>,
};
