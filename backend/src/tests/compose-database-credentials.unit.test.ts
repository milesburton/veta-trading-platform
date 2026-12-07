import { readdirSync, readFileSync } from "node:fs";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";

const REPO_ROOT = new URL("../../../", import.meta.url).pathname;

test("[compose] database URLs never hard-code a password", () => {
  const offenders = readdirSync(REPO_ROOT)
    .filter((name) => /^compose.*\.yml$/.test(name))
    .flatMap((name) =>
      readFileSync(`${REPO_ROOT}${name}`, "utf8")
        .split("\n")
        .map((line, index) => ({ line, at: `${name}:${index + 1}` }))
    )
    .filter(({ line }) =>
      /postgres(ql)?:\/\/[^:@\s]+:(?!\$\{)[^@\s]*@/.test(
        line.replace(/\$\{POSTGRES_USER[^}]*\}/, "user")
      )
    )
    .map(({ at }) => at);
  assertEquals(offenders, []);
});
