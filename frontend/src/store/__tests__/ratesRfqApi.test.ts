import { configureStore } from "@reduxjs/toolkit";
import { ratesRfqApi } from "@veta/frontend/store/ratesRfqApi";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const NativeRequest = Request;

describe("ratesRfqApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hits the gateway RFQ routes and unwraps the lists", async () => {
    vi.stubGlobal(
      "Request",
      class extends NativeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(typeof input === "string" ? `http://localhost${input}` : input, init);
        }
      }
    );
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const req = input as Request;
      calls.push(`${req.method} ${new URL(req.url).pathname}`);
      return new Response(
        JSON.stringify({ rfqs: [{ rfqId: "RR1" }], dealers: [{ id: "NBM" }], rfqId: "RR1" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    const store = configureStore({
      reducer: { [ratesRfqApi.reducerPath]: ratesRfqApi.reducer },
      middleware: (gdm) => gdm().concat(ratesRfqApi.middleware),
    });
    const dealers = await store.dispatch(ratesRfqApi.endpoints.listRatesDealers.initiate());
    const rfqs = await store.dispatch(ratesRfqApi.endpoints.listRatesRfqs.initiate());
    await store.dispatch(
      ratesRfqApi.endpoints.sendRatesRfq.initiate({
        product: {
          type: "irs",
          index: "SOFR",
          swap: {
            startYears: 0,
            tenorYears: 5,
            fixedRate: 0.04,
            direction: "pay-fixed",
            notional: 1e8,
          },
        },
        basis: "rate",
        panel: ["NBM"],
        ttlSeconds: 45,
        deltaHedge: false,
      })
    );
    await store.dispatch(
      ratesRfqApi.endpoints.actOnRatesRfq.initiate({ rfqId: "RR1", action: "pass" })
    );
    expect(dealers.data?.[0]?.id).toBe("NBM");
    expect(rfqs.data?.[0]?.rfqId).toBe("RR1");
    expect(calls).toEqual(
      expect.arrayContaining([
        "GET /api/gateway/rates/rfq/dealers",
        "GET /api/gateway/rates/rfq",
        "POST /api/gateway/rates/rfq",
        "POST /api/gateway/rates/rfq/RR1/pass",
      ])
    );
  });
});
