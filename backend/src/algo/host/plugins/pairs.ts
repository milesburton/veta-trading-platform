import type { LegPlugin } from "../legs.ts";
import { decideProgram, fractionParam, programLegs } from "../program.ts";

/**
 * PAIRS: trade the spread between two symbols (ADR 0021).
 *
 * Works the order's symbol on its side and a second symbol on the opposite side, the hedge ratio
 * times the quantity, keeping the two legs' completion within the imbalance allowed of each other.
 * The order's own leg keeps its limit price; the second leg goes at the market. The order
 * finishes once both legs have filled.
 */
export const pairsPlugin: LegPlugin<Record<string, never>> = {
  kind: "legs",
  strategy: "PAIRS",
  minIntervalMs: 1_000,
  assets: (order, params) => programLegs(order, params).map((l) => l.asset),
  initialState: () => ({}),
  decide: ({ order, params, quotes, legs, state }) =>
    decideProgram(
      programLegs(order, params),
      legs,
      quotes,
      { tolerance: fractionParam(params, "maxImbalancePct", 10) },
      state
    ),
};
