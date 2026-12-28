import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import {
  step6OrderJourney,
  stepsAfterLogin,
  submitOrderEnabled,
} from "../../../synthetic-probe/probe.ts";

test("synthetic probe: the order step is off unless PROBE_SUBMIT_ORDER is switched on", () => {
  for (const off of [undefined, "", "false", "0", "no", "off", "maybe"]) {
    assertEquals(submitOrderEnabled(off), false, `"${off}" should be off`);
  }
  for (const on of ["true", "TRUE", "1", "yes", "on", " on "]) {
    assertEquals(submitOrderEnabled(on), true, `"${on}" should be on`);
  }
});

test("synthetic probe: step 6 (order journey) runs only when submitting orders", () => {
  assertEquals(stepsAfterLogin(false).length, 3);
  assertEquals(stepsAfterLogin(false).includes(step6OrderJourney), false);
  assertEquals(stepsAfterLogin(true).length, 4);
  assertEquals(stepsAfterLogin(true).at(-1), step6OrderJourney);
});
