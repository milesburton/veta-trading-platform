import { test } from "#veta/test";
import { assertEquals, assertMatch } from "#veta/test-assert";
import { createExecIdGenerator } from "./exec-id.ts";

test("execution ids count up within a run", () => {
  const next = createExecIdGenerator("EX", "RUN1");
  assertEquals([next(), next()], ["EX-RUN1-00000001", "EX-RUN1-00000002"]);
});

test("execution ids are not reused after a restart", () => {
  const beforeRestart = createExecIdGenerator("EX");
  const afterRestart = createExecIdGenerator("EX");
  const ids = [beforeRestart(), beforeRestart(), afterRestart(), afterRestart()];
  assertEquals(new Set(ids).size, ids.length);
  assertMatch(ids[0], /^EX-[0-9A-Z]+-\d{8}$/);
});
