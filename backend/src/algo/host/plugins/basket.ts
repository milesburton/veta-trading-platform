import type { LegPlugin } from "../legs.ts";
import { decideProgram, fractionParam, programLegs } from "../program.ts";

/**
 * BASKET: execute a list of orders as one program (ADR 0021).
 *
 * The order is the first leg; the others come from its legs parameter. Every child is capped at
 * the chosen share of its symbol's visible depth, and no leg's completion may run more than the
 * balance tolerance ahead of the slowest leg's. The order's own leg keeps its limit price; the
 * others go at the market. The order finishes once every leg has filled.
 */
export const basketPlugin: LegPlugin<Record<string, never>> = {
  kind: "legs",
  strategy: "BASKET",
  minIntervalMs: 1_000,
  assets: (order, params) => programLegs(order, params).map((l) => l.asset),
  initialState: () => ({}),
  decide: ({ order, params, quotes, legs, state }) =>
    decideProgram(
      programLegs(order, params),
      legs,
      quotes,
      {
        tolerance: fractionParam(params, "balanceTolPct", 10),
        participation: fractionParam(params, "maxParticipationPct", 10),
      },
      state
    ),
};
