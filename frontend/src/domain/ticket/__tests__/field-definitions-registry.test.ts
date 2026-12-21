import { STRATEGIES } from "@shared/primitives";
import {
  quantityLabel,
  quantitySubLabel,
  STRATEGY_OPTIONS,
} from "@veta/frontend/domain/ticket/fieldDefinitions";
import { FIELD_REGISTRY, FK, getFieldDef } from "@veta/frontend/domain/ticket/fieldRegistry";
import { describe, expect, it } from "vite-plus/test";

describe("ticket field definitions", () => {
  it("contains every strategy, core first, in the shared order", () => {
    expect(STRATEGY_OPTIONS.map((s) => s.value)).toEqual([...STRATEGIES]);
  });

  it("labels plugin strategies with their catalogue title", () => {
    expect(STRATEGY_OPTIONS.find((s) => s.value === "TRAILING_STOP")?.label).toBe(
      "TRAILING STOP, Trailing stop"
    );
  });

  it("returns quantity labels by instrument type", () => {
    expect(quantityLabel("option")).toBe("Contracts");
    expect(quantityLabel("bond")).toBe("Quantity");
    expect(quantityLabel("equity")).toBe("Quantity");
  });

  it("returns quantity sub-labels by instrument type", () => {
    expect(quantitySubLabel("option")).toBe("(1 contract = 100 shares)");
    expect(quantitySubLabel("bond")).toBe("(bonds)");
    expect(quantitySubLabel("equity")).toBe("(shares)");
  });
});

describe("ticket field registry", () => {
  it("contains canonical keys in expected sections", () => {
    expect(getFieldDef(FK.SIDE)?.section).toBe("order");
    expect(getFieldDef(FK.VENUE)?.section).toBe("routing");
    expect(getFieldDef(FK.OPTION_TYPE)?.section).toBe("instrument");
    expect(getFieldDef(FK.BOND_SYMBOL)?.section).toBe("instrument");
  });

  it("marks required and visible defaults correctly", () => {
    expect(getFieldDef(FK.SIDE)?.defaultRequired).toBe(true);
    expect(getFieldDef(FK.SIDE)?.defaultVisible).toBe(true);
    expect(getFieldDef(FK.OPTION_TYPE)?.defaultRequired).toBe(false);
    expect(getFieldDef(FK.OPTION_TYPE)?.defaultVisible).toBe(false);
  });

  it("returns undefined for unknown keys", () => {
    expect(getFieldDef("does-not-exist")).toBeUndefined();
  });

  it("registers unique field keys", () => {
    const keys = FIELD_REGISTRY.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
