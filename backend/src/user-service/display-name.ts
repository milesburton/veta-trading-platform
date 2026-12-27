// Display names must read like a person's name (first and last), so blotters, alerts and the
// persona picker never show "a1234" or "testerertesterer".

const NAME_PATTERN = /^[\p{L}][\p{L}'’.-]*(?: [\p{L}][\p{L}'’.-]*)+$/u;

const RULES: readonly [(name: string, userId: string) => boolean, string][] = [
  [(name) => name.length >= 3 && name.length <= 60, "display name must be 3 to 60 characters"],
  [(name) => NAME_PATTERN.test(name), "display name must be a first and last name, letters only"],
  [
    (name, userId) => name.toLowerCase() !== userId.toLowerCase(),
    "display name must differ from the username",
  ],
];

/** The first rule the name breaks, or null when it reads like a real name. */
export function displayNameError(raw: string | undefined, userId: string): string | null {
  const name = (raw ?? "").trim().replace(/\s+/g, " ");
  return RULES.find(([ok]) => !ok(name, userId))?.[1] ?? null;
}
