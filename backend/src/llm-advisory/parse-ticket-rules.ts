const TIF_PATTERNS = [
  ["IOC", /\bioc\b|\bimmediate[\s-]+or[\s-]+cancel(?:l?ed)?\b/i],
  ["FOK", /\bfok\b|\bfill[\s-]+or[\s-]+kill/i],
  ["GTC", /\bgtc\b|\bgood[\s-]+(?:un)?til+[\s-]+cancel(?:l?ed)?\b/i],
  ["DAY", /\bday[\s-]+order\b|\b(?:good )?for the day\b|\btif day\b/i],
] as const;

const BUY_WORDS = /\b(?:buy|purchase)\b/i;
const SELL_WORDS = /\b(?:sell|dump|offload)\b/i;
const NUMBER_WORDS =
  /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|dozen|hundred|thousand|million)\b/i;

export function withoutTimeInForce(input: string): string {
  return TIF_PATTERNS.reduce((text, [, pattern]) => text.replace(pattern, ""), input)
    .replace(/[\s,]+$/, "")
    .trim();
}

export function asksForBothSides(input: string): boolean {
  return BUY_WORDS.test(input) && SELL_WORDS.test(input);
}

// docs: /platform/llm-advisory/#quick-trade-parsing
export function withStatedTerms(candidate: unknown, input: string): unknown {
  if (typeof candidate !== "object" || candidate === null) return candidate;
  const { tif: _guess, quantity, ...rest } = candidate as Record<string, unknown>;
  const tif = TIF_PATTERNS.find(([, pattern]) => pattern.test(input))?.[0];
  return {
    ...rest,
    ...(quantity !== undefined && NUMBER_WORDS.test(input) ? { quantity } : {}),
    ...(tif ? { tif } : {}),
  };
}
