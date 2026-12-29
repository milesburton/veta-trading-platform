import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";

const DEPLOY = readFileSync(new URL("../../../scripts/homelab-deploy.sh", import.meta.url), "utf8");

const pullImages = /^pull_images\(\) \{\n[\s\S]*?\n\}\n/m.exec(DEPLOY)?.[0] ?? "";

/** Runs pull_images with docker stubbed to fail `failures` times, returning its status and call count. */
function runPull(failures: number): { status: number | null; calls: number } {
  const script = `
calls=0
log() { :; }
sleep() { :; }
docker() { calls=$((calls + 1)); [[ $calls -gt ${failures} ]]; }
COMPOSE_FILES=(); PROFILES=(); PULL_ATTEMPTS=3
${pullImages}
pull_images; status=$?
echo "$calls"
exit $status`;
  const run = spawnSync("bash", ["-c", script], { encoding: "utf8" });
  return { status: run.status, calls: Number(run.stdout.trim()) };
}

test("[deploy-pull] pull_images is defined", () => {
  assert(pullImages.length > 0, "pull_images() not found in homelab-deploy.sh");
});

test("[deploy-pull] a pull that recovers on retry succeeds", () => {
  assertEquals(runPull(2), { status: 0, calls: 3 });
});

test("[deploy-pull] a pull that keeps failing fails after three attempts", () => {
  assertEquals(runPull(5), { status: 1, calls: 3 });
});

test("[deploy-pull] a failed pull stops the deploy before the stack restarts", () => {
  const gate = DEPLOY.indexOf("if ! pull_images; then");
  const restart = DEPLOY.indexOf("Restarting stack");
  assert(gate > 0 && restart > gate, "pull gate must come before the restart");
  assert(!DEPLOY.includes("pull returned non-zero"), "the old carry-on branch is back");
});

test("[deploy-pull] success requires the gateway to run the pulled image", () => {
  const check = DEPLOY.indexOf('"$running_image" != "$pulled_image"');
  const live = DEPLOY.indexOf("✅ Live:");
  assert(check > 0 && live > check, "image check must come before recording the live version");
});
