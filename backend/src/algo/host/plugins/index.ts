import type { PluginStrategy } from "#veta/primitives";
import type { AlgoPlugin } from "../plugin.ts";
import { adaptivePlugin } from "./adaptive.ts";
import { pegPlugin } from "./peg.ts";
import { stopPlugin } from "./stop.ts";
import { trailingStopPlugin } from "./trailing-stop.ts";

/** Every plugin the host runs. Typed by strategy, so a missing plugin fails to compile. */
export const PLUGINS: Readonly<Record<PluginStrategy, AlgoPlugin<unknown>>> = {
  PEG: pegPlugin as AlgoPlugin<unknown>,
  STOP: stopPlugin as AlgoPlugin<unknown>,
  TRAILING_STOP: trailingStopPlugin as AlgoPlugin<unknown>,
  ADAPTIVE: adaptivePlugin as AlgoPlugin<unknown>,
};
