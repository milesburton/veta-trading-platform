import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { fanOutBreaker } from "../gateway/breaker-fanout.ts";

const sinks = () => {
  const calls: string[] = [];
  return {
    calls,
    all: () => void calls.push("all"),
    user: (id: string) => void calls.push(`user:${id}`),
    roles: (roles: string[]) => void calls.push(`roles:${roles.join(",")}`),
  };
};

test("[breaker-fanout] a symbol halt goes to everyone", () => {
  const s = sinks();
  fanOutBreaker({ scope: "symbol", scopeValue: "AAPL" }, s);
  assertEquals(s.calls, ["all"]);
});

test("[breaker-fanout] a user halt, with its P&L, goes only to that user and oversight", () => {
  const s = sinks();
  fanOutBreaker({ scope: "user", targetUserId: "t-1", observedValue: -60_000 }, s);
  fanOutBreaker({ scope: "user" }, s);
  assertEquals(s.calls, ["user:t-1", "roles:admin,compliance", "roles:admin,compliance"]);
});
