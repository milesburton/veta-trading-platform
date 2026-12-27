import { configureStore } from "@reduxjs/toolkit";
import { render, screen } from "@testing-library/react";
import { DashboardContext, DEFAULT_LAYOUT } from "@veta/frontend/components/DashboardLayout";
import { StatusBar } from "@veta/frontend/components/StatusBar";
import { alertsSlice } from "@veta/frontend/store/alertsSlice";
import { authSlice } from "@veta/frontend/store/authSlice";
import { feedSlice } from "@veta/frontend/store/feedSlice";
import { killSwitchSlice } from "@veta/frontend/store/killSwitchSlice";
import { marketSlice } from "@veta/frontend/store/marketSlice";
import { ordersSlice } from "@veta/frontend/store/ordersSlice";
import { servicesApi } from "@veta/frontend/store/servicesApi";
import { themeSlice } from "@veta/frontend/store/themeSlice";
import { uiSlice } from "@veta/frontend/store/uiSlice";
import { windowSlice } from "@veta/frontend/store/windowSlice";
import { Model } from "flexlayout-react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../MarketHoursModeBadge.tsx", () => ({ MarketHoursModeBadge: () => null }));
vi.mock("../MarketSessionBadge.tsx", () => ({ MarketSessionBadge: () => null }));
vi.mock("../MarketHolidayBadge.tsx", () => ({ MarketHolidayBadge: () => null }));
vi.mock("../UniverseBadge.tsx", () => ({ UniverseBadge: () => null }));

vi.mock("../../store/gatewayApi.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../store/gatewayApi.ts")>();
  return {
    ...original,
    useQueryLogsQuery: () => ({
      data: undefined,
      isFetching: false,
      error: undefined,
      refetch: vi.fn(),
    }),
  };
});

vi.mock("../../store/servicesApi", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../store/servicesApi")>();
  return {
    ...original,
    useGetServiceHealthQuery: (svc: { name: string; url: string }) => ({
      data: {
        name: svc.name,
        url: svc.url,
        state: "ok" as const,
        version: "1.0.0",
        meta: {},
        lastChecked: Date.now(),
      },
      isError: false,
      isLoading: false,
    }),
    useGetDataDepthQuery: () => ({
      data: undefined,
      isLoading: true,
    }),
  };
});

function makeStore() {
  return configureStore({
    reducer: {
      auth: authSlice.reducer,
      feed: feedSlice.reducer,
      market: marketSlice.reducer,
      orders: ordersSlice.reducer,
      ui: uiSlice.reducer,
      windows: windowSlice.reducer,
      killSwitch: killSwitchSlice.reducer,
      alerts: alertsSlice.reducer,
      theme: themeSlice.reducer,
      [servicesApi.reducerPath]: servicesApi.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(servicesApi.middleware),
    preloadedState: {
      market: {
        assets: [],
        prices: {},
        priceHistory: {},
        sessionOpen: {},
        candleHistory: {},
        candlesReady: {},
        connected: true,
        connectionFailures: 0,
        orderBook: {},
        sessionPhase: "CONTINUOUS" as const,
      },
    },
  });
}

describe("StatusBar – when services return OK", () => {
  it("renders OK state for all services", () => {
    render(
      <Provider store={makeStore()}>
        <DashboardContext.Provider
          value={{
            layout: DEFAULT_LAYOUT,
            setLayout: vi.fn(),
            activePanelIds: new Set(),
            addPanel: vi.fn(),
            removePanel: vi.fn(),
            removeTabById: vi.fn(),
            popOutTab: vi.fn(),
            resetLayout: vi.fn(),
            storageKey: "dashboard-layout",
            model: Model.fromJson({
              global: {},
              layout: { type: "row", children: [] },
            }),
            setModel: vi.fn(),
          }}
        >
          <StatusBar />
        </DashboardContext.Provider>
      </Provider>
    );
    expect(screen.getAllByText(/VETA/)[0]).toBeInTheDocument();
  });
});
