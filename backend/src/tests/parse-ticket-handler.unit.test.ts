import { test } from "#veta/test";
import { assert, assertEquals } from "#veta/test-assert";
import type { ILlmProvider, LlmProviderResponse } from "#veta/types/llm-advisory";
import { handleParseTicket, type ParseTicketDeps } from "../llm-advisory/parse-ticket-handler.ts";

function handle(req: Request, deps: Omit<ParseTicketDeps, "enabled">): Promise<Response> {
  return handleParseTicket(req, { enabled: true, ...deps });
}

interface FakeProviderOpts {
  available?: boolean;
  generate?: (prompt: string, system: string) => Promise<LlmProviderResponse>;
}

function makeProvider(opts: FakeProviderOpts = {}): ILlmProvider {
  return {
    providerId: "fake",
    modelId: "test",
    isAvailable() {
      return Promise.resolve(opts.available ?? true);
    },
    generate(prompt, system) {
      if (opts.generate) return opts.generate(prompt, system);
      return Promise.resolve({
        text: '{"side":"BUY","symbol":"AAPL","quantity":500,"limitPrice":200}',
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 1,
        rawResponse: "",
      });
    },
  };
}

function jsonRequest(body: unknown): Request {
  return new Request("http://x/parse-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("handleParseTicket, happy path returns parsed intent", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl @ 200" }), {
    provider: makeProvider(),
  });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.intent.side, "BUY");
  assertEquals(body.intent.symbol, "AAPL");
  assertEquals(body.intent.quantity, 500);
  assertEquals(body.intent.limitPrice, 200);
});

test("handleParseTicket, rejects empty / oversize input with 400", async () => {
  const empty = await handle(jsonRequest({ input: "" }), { provider: makeProvider() });
  assertEquals(empty.status, 400);
  await empty.body?.cancel();

  const oversize = await handle(jsonRequest({ input: "x".repeat(300) }), {
    provider: makeProvider(),
  });
  assertEquals(oversize.status, 400);
  await oversize.body?.cancel();
});

test("handleParseTicket, returns 503 quick_trade_disabled when the switch is off", async () => {
  const res = await handleParseTicket(jsonRequest({ input: "buy 500 aapl" }), {
    provider: makeProvider(),
    enabled: false,
  });
  assertEquals(res.status, 503);
  assertEquals((await res.json()).error, "quick_trade_disabled");
});

test("handleParseTicket, returns 503 when provider not available", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl" }), {
    provider: makeProvider({ available: false }),
  });
  assertEquals(res.status, 503);
  const body = await res.json();
  assertEquals(body.error, "llm_unavailable");
});

test("handleParseTicket, returns 503 when provider throws", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl" }), {
    provider: makeProvider({
      generate: () => Promise.reject(new Error("boom")),
    }),
  });
  assertEquals(res.status, 503);
  const body = await res.json();
  assertEquals(body.error, "llm_generate_failed");
});

test("handleParseTicket, strips markdown fences from model output", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl @ 200" }), {
    provider: makeProvider({
      generate: () =>
        Promise.resolve({
          text: '```json\n{"side":"BUY","symbol":"AAPL","quantity":500}\n```',
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 1,
          rawResponse: "",
        }),
    }),
  });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.intent.symbol, "AAPL");
});

test("handleParseTicket, returns 422 on schema-mismatched response", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl" }), {
    provider: makeProvider({
      generate: () =>
        Promise.resolve({
          text: '{"side":"INVALID","symbol":"AAPL"}',
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 1,
          rawResponse: "",
        }),
    }),
  });
  assertEquals(res.status, 422);
});

test("handleParseTicket, returns 422 when model emits explicit error", async () => {
  const res = await handle(jsonRequest({ input: "hedge half my book" }), {
    provider: makeProvider({
      generate: () =>
        Promise.resolve({
          text: '{"error":"unparseable"}',
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 1,
          rawResponse: "",
        }),
    }),
  });
  assertEquals(res.status, 422);
  const body = await res.json();
  assertEquals(body.error, "unparseable");
});

test("handleParseTicket, returns 422 when symbol not in allowed list", async () => {
  const res = await handle(
    jsonRequest({ input: "buy 500 unknownsym", symbols: ["AAPL", "MSFT"] }),
    {
      provider: makeProvider({
        generate: () =>
          Promise.resolve({
            text: '{"side":"BUY","symbol":"UNKNOWNSYM","quantity":500}',
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: 1,
            rawResponse: "",
          }),
      }),
    }
  );
  assertEquals(res.status, 422);
  const body = await res.json();
  assertEquals(body.error, "unknown_symbol");
});

test("handleParseTicket, passes through symbol when in allowed list", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl", symbols: ["AAPL", "MSFT"] }), {
    provider: makeProvider({
      generate: () =>
        Promise.resolve({
          text: '{"side":"BUY","symbol":"AAPL","quantity":500}',
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 1,
          rawResponse: "",
        }),
    }),
  });
  assertEquals(res.status, 200);
});

test("handleParseTicket, sanitises control chars from input before prompt", async () => {
  let receivedPrompt = "";
  const res = await handle(jsonRequest({ input: "buy 500 aapl\n\rmalicious" }), {
    provider: makeProvider({
      generate: (prompt) => {
        receivedPrompt = prompt;
        return Promise.resolve({
          text: '{"side":"BUY","symbol":"AAPL"}',
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 1,
          rawResponse: "",
        });
      },
    }),
  });
  assertEquals(res.status, 200);
  assert(!receivedPrompt.includes("\n\r"), "control chars must be stripped from prompt");
});

test("handleParseTicket, rejects invalid JSON body with 400", async () => {
  const req = new Request("http://x/parse-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "not json",
  });
  const res = await handle(req, { provider: makeProvider() });
  assertEquals(res.status, 400);
});

test("handleParseTicket, a provider that never answers yields 504 llm_timeout", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl" }), {
    provider: makeProvider({ generate: () => new Promise(() => {}) }),
    abortMs: 20,
  });
  assertEquals(res.status, 504);
  assertEquals((await res.json()).error, "llm_timeout");
});

test("handleParseTicket, a throwing provider yields 503 llm_generate_failed", async () => {
  const res = await handle(jsonRequest({ input: "buy 500 aapl" }), {
    provider: makeProvider({ generate: () => Promise.reject(new Error("boom")) }),
  });
  assertEquals(res.status, 503);
  assertEquals((await res.json()).error, "llm_generate_failed");
});

test("handleParseTicket, accepts the full asset list including currency pairs", async () => {
  let prompt = "";
  const symbols = ["EUR/USD", ...Array.from({ length: 2_500 }, (_, i) => `SYM${i}`)];
  const res = await handle(jsonRequest({ input: "buy 50000 euro dollar at 1.085", symbols }), {
    provider: makeProvider({
      generate: (p) => {
        prompt = p;
        return Promise.resolve({
          text: '{"side":"BUY","symbol":"EUR/USD","quantity":50000,"limitPrice":1.085}',
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 1,
          rawResponse: "",
        });
      },
    }),
  });
  assertEquals(res.status, 200);
  assertEquals((await res.json()).intent.symbol, "EUR/USD");
  assertEquals(prompt, "Instruction: buy 50000 euro dollar at 1.085");
});

test("handleParseTicket, refuses a buy and a sell together without asking the model", async () => {
  let asked = false;
  const res = await handle(jsonRequest({ input: "buy some apple and sell some tesla" }), {
    provider: makeProvider({
      generate: () => {
        asked = true;
        return Promise.reject(new Error("should not be called"));
      },
    }),
  });
  assertEquals(res.status, 422);
  assertEquals(asked, false);
});
