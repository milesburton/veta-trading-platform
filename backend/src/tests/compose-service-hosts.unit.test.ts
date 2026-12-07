import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { SERVICE_REGISTRY } from "../../../shared/serviceRegistry.ts";

const REPO_ROOT = new URL("../../../", import.meta.url).pathname;

const GATEWAY_EXCLUSIONS = new Set(
  SERVICE_REGISTRY.filter((s) => s.excludeFromGatewayHostEnv).map(
    (s) => `gateway: ${s.envPrefix}_HOST`
  )
);

interface ComposeService {
  readonly command?: string | readonly string[];
  readonly environment?: Readonly<Record<string, unknown>>;
}

function entryFile(service: ComposeService): string | undefined {
  return [service.command ?? []]
    .flat()
    .join(" ")
    .match(/\/app\/(backend\/src\/[\w/-]+\.ts)/)?.[1];
}

function localhostDefaults(source: string): string[] {
  return [...source.matchAll(/process\.env\.(\w+)_HOST\s*(?:\|\||\?\?)\s*"localhost"/g)].map(
    (match) => match[1]
  );
}

test("[compose] every service is given the address of each service it calls", () => {
  const compose = parse(readFileSync(`${REPO_ROOT}compose.yml`, "utf8"), {
    merge: true,
    maxAliasCount: -1,
  }) as {
    services: Record<string, ComposeService>;
  };
  const checked = Object.entries(compose.services).flatMap(([name, service]) => {
    const file = entryFile(service);
    if (!file || !existsSync(`${REPO_ROOT}${file}`)) return [];
    const env = service.environment ?? {};
    return localhostDefaults(readFileSync(`${REPO_ROOT}${file}`, "utf8")).map((target) => ({
      at: `${name}: ${target}_HOST`,
      set: `${target}_HOST` in env || `${target}_URL` in env,
    }));
  });
  assertEquals(checked.length > 0, true);
  assertEquals(
    checked.filter(({ at, set }) => !set && !GATEWAY_EXCLUSIONS.has(at)).map(({ at }) => at),
    []
  );
});
