import { DEFAULT_TIMEOUT_MS } from "./parse-ticket-provider.ts";
import { asksForBothSides, withoutTimeInForce, withStatedTerms } from "./parse-ticket-rules.ts";
import { ParseTicketRequestSchema, QuickTradeIntentSchema } from "./parse-ticket-schema.ts";
import type { ILlmProvider } from "./providers/interface.ts";

const PARSE_TICKET_SYSTEM_PROMPT = `You convert a trading instruction into one JSON order. Reply with JSON only.

Fields:
side: "BUY" or "SELL" (required)
symbol: the uppercase US ticker, or a currency pair such as EUR/USD (required). Turn company names into tickers: apple is AAPL, microsoft is MSFT, google is GOOGL.
quantity: whole number. "2k" is 2000, "five hundred" is 500.
limitPrice: number, only when a price is given.
strategy: LIMIT, TWAP, POV, VWAP, ICEBERG, SNIPER, ARRIVAL_PRICE, IS or MOMENTUM. Spread over a time is TWAP. A percentage of volume is POV.
twapDurationMinutes: number, only with TWAP.
povRatePercent: number, only with POV.
icebergVisibleQty: number, only with ICEBERG.

Leave out any field the instruction does not mention. If it is not a single order, reply {"error":"unparseable"}.

Example: "work 2k msft at 15% of volume"
{"side":"BUY","symbol":"MSFT","quantity":2000,"strategy":"POV","povRatePercent":15}`;

function stripControlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    out += code < 0x20 || code === 0x7f ? " " : raw[i];
  }
  return out;
}

function buildUserPrompt(input: string): string {
  return `Instruction: ${withoutTimeInForce(stripControlChars(input).slice(0, 200))}`;
}

function stripFences(s: string): string {
  return s
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function extractFirstJsonObject(raw: string): string | null {
  const stripped = stripFences(raw);
  const start = stripped.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return stripped.slice(start, i + 1);
    }
  }
  return null;
}

export interface ParseTicketDeps {
  provider: ILlmProvider;
  abortMs?: number;
  enabled: boolean;
}

class GenerateTimeoutError extends Error {}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GenerateTimeoutError()), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export async function handleParseTicket(req: Request, deps: ParseTicketDeps): Promise<Response> {
  if (!deps.enabled) {
    return jsonResponse({ error: "quick_trade_disabled" }, 503);
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return jsonResponse({ error: "invalid json body" }, 400);
  }

  const parsed = ParseTicketRequestSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return jsonResponse({ error: "validation_failed", issues: parsed.error.issues }, 400);
  }

  if (asksForBothSides(parsed.data.input)) {
    return jsonResponse({ error: "unparseable" }, 422);
  }

  const available = await deps.provider.isAvailable();
  if (!available) {
    return jsonResponse({ error: "llm_unavailable" }, 503);
  }

  const userPrompt = buildUserPrompt(parsed.data.input);

  let responseText: string;
  try {
    const response = await withTimeout(
      deps.provider.generate(userPrompt, PARSE_TICKET_SYSTEM_PROMPT),
      deps.abortMs ?? DEFAULT_TIMEOUT_MS
    );
    responseText = response.text;
  } catch (err) {
    if (err instanceof GenerateTimeoutError) return jsonResponse({ error: "llm_timeout" }, 504);
    return jsonResponse({ error: "llm_generate_failed" }, 503);
  }

  const candidate = extractFirstJsonObject(responseText);
  if (!candidate) {
    return jsonResponse({ error: "unparseable" }, 422);
  }

  let obj: unknown;
  try {
    obj = JSON.parse(candidate);
  } catch {
    return jsonResponse({ error: "unparseable" }, 422);
  }

  if (
    obj &&
    typeof obj === "object" &&
    "error" in obj &&
    typeof (obj as { error: unknown }).error === "string"
  ) {
    return jsonResponse({ error: (obj as { error: string }).error }, 422);
  }

  const intent = QuickTradeIntentSchema.safeParse(withStatedTerms(obj, parsed.data.input));
  if (!intent.success) {
    return jsonResponse({ error: "schema_mismatch", issues: intent.error.issues }, 422);
  }

  if (parsed.data.symbols && !parsed.data.symbols.includes(intent.data.symbol)) {
    return jsonResponse({ error: "unknown_symbol" }, 422);
  }

  return jsonResponse({ intent: intent.data }, 200);
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
