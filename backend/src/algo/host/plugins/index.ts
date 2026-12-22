import type { PluginStrategy } from "#veta/primitives";
import type { AlgoPlugin } from "../plugin.ts";
import { adaptivePlugin } from "./adaptive.ts";
import { closePlugin } from "./close.ts";
import { ladderPlugin } from "./ladder.ts";
import { liquiditySeekingPlugin } from "./liquidity-seeking.ts";
import { openPlugin } from "./open.ts";
import { pegPlugin } from "./peg.ts";
import { stopPlugin } from "./stop.ts";
import { trailingStopPlugin } from "./trailing-stop.ts";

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
};
