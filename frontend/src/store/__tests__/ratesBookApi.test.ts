import { configureStore } from "@reduxjs/toolkit";
import { ratesBookApi } from "@veta/frontend/store/ratesBookApi";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const NativeRequest = Request;

function createStore() {
  return configureStore({
    reducer: { [ratesBookApi.reducerPath]: ratesBookApi.reducer },
    middleware: (gdm) => gdm().concat(ratesBookApi.middleware),
  });
}

describe("ratesBookApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hits the gateway rates routes with the right verbs", async () => {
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
      return new Response(JSON.stringify({ trades: [{ tradeId: "RT1" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const store = createStore();
    const product = {
      type: "irs" as const,
      index: "SOFR" as const,
      swap: {
        startYears: 0,
        tenorYears: 5,
        fixedRate: 0.04,
        direction: "pay-fixed" as const,
        notional: 1e8,
      },
    };
    await store.dispatch(ratesBookApi.endpoints.getRatesCatalogue.initiate());
    await store.dispatch(ratesBookApi.endpoints.priceRatesProduct.initiate({ product }));
    await store.dispatch(ratesBookApi.endpoints.bookRatesTrade.initiate({ product }));
    const listed = await store.dispatch(ratesBookApi.endpoints.listRatesTrades.initiate());
    await store.dispatch(ratesBookApi.endpoints.getRatesPositions.initiate());
    await store.dispatch(ratesBookApi.endpoints.cancelRatesTrade.initiate("RT1"));
    expect(listed.data?.[0]?.tradeId).toBe("RT1");
    // Booking and cancelling invalidate the blotter and positions, so those refetch too.
    expect(calls).toEqual(
      expect.arrayContaining([
        "GET /api/gateway/rates/catalogue",
        "POST /api/gateway/rates/price",
        "POST /api/gateway/rates/trades",
        "GET /api/gateway/rates/trades",
        "GET /api/gateway/rates/positions",
        "PUT /api/gateway/rates/trades/RT1/cancel",
      ])
    );
  });
});
