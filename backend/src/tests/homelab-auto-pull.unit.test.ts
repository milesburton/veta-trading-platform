import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll } from "vitest";
import { test } from "#veta/test";
import { assertEquals, assertStringIncludes } from "#veta/test-assert";

const SCRIPT = path.resolve(
  fileURLToPath(import.meta.url),
  "../../../../scripts/homelab-auto-pull.sh"
);
const STACK = mkdtempSync(path.join(tmpdir(), "auto-pull-"));
afterAll(() => rmSync(STACK, { recursive: true, force: true }));

const SHA = "a".repeat(40);
const MAIN_SHA = "b".repeat(40);

type Run = { status: string; conclusion: string | null; head_sha: string };
const runs = (...r: Run[]) => JSON.stringify({ total_count: r.length, workflow_runs: r });
const done = (conclusion: string, head_sha = SHA): Run => ({
  status: "completed",
  conclusion,
  head_sha,
});

/**
 * Sources the script for its functions, stubs github_api with canned responses keyed on
 * the query (head_sha= or branch=), and runs ci_gate. `null` makes that API call fail.
 * The program is fixed; paths and responses reach it only through the environment.
 */
const PROGRAM = `
  set -e
  AUTO_PULL_SOURCE_ONLY=1 STACK_DIR="$TEST_STACK" DEPLOY_SCRIPT=/bin/true source "$TEST_SCRIPT"
  respond() { [[ "$1" == "FAIL" ]] && return 1; printf '%s' "$1"; }
  github_api() {
    case "$1" in
      *head_sha=*) respond "$BY_SHA" ;;
      *branch=*) respond "$ON_MAIN" ;;
      *) return 1 ;;
    esac
  }
  set +e
  ci_gate "$TEST_SHA"
  echo "exit=$?"
`;

function gate(bySha: string | null, onMain: string | null = runs()): { code: number; log: string } {
  const out = execFileSync("bash", ["-c", PROGRAM], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      TEST_STACK: STACK,
      TEST_SCRIPT: SCRIPT,
      TEST_SHA: SHA,
      BY_SHA: bySha ?? "FAIL",
      ON_MAIN: onMain ?? "FAIL",
    },
  });
  const code = Number(/exit=(\d+)/.exec(out)?.[1] ?? -1);
  return { code, log: out };
}

test("[auto-pull] deploys a commit whose CI run succeeded", () => {
  assertEquals(gate(runs(done("success"))).code, 0);
});

test("[auto-pull] refuses a commit whose CI run failed or was cancelled", () => {
  for (const conclusion of ["failure", "cancelled", "timed_out"]) {
    const { code, log } = gate(runs(done(conclusion)));
    assertEquals(code, 1);
    assertStringIncludes(log, `CI for aaaaaaa concluded ${conclusion}, refusing`);
  }
});

test("[auto-pull] waits while the commit's CI run is still going", () => {
  const { code, log } = gate(runs({ status: "in_progress", conclusion: null, head_sha: SHA }));
  assertEquals(code, 1);
  assertStringIncludes(log, "still running");
});

test("[auto-pull] a [skip ci] commit deploys only when main's latest completed run is green", () => {
  assertEquals(gate(runs(), runs(done("success", MAIN_SHA))).code, 0);
  const { code, log } = gate(runs(), runs(done("failure", MAIN_SHA)));
  assertEquals(code, 1);
  assertStringIncludes(log, "latest CI run on main (bbbbbbb) concluded failure, refusing");
});

test("[auto-pull] a [skip ci] commit with no completed run on main does not deploy", () => {
  const { code, log } = gate(runs(), runs());
  assertEquals(code, 1);
  assertStringIncludes(log, "no completed CI run on main");
});

test("[auto-pull] an API failure is treated as not ready", () => {
  assertEquals(gate(null).code, 1);
  const { code, log } = gate(runs(), null);
  assertEquals(code, 1);
  assertStringIncludes(log, "API request failed for main");
});
