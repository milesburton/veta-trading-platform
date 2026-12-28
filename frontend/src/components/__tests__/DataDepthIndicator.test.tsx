import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen } from "@testing-library/react";
import { DATA_DEPTH_DRAWER_ID } from "@veta/frontend/components/drawers/DataDepthDrawer";
import { DrawersProvider, useDrawers } from "@veta/frontend/components/drawers/DrawersContext";
import { DataDepthIndicator } from "@veta/frontend/components/StatusBar";
import { authSlice, setUser } from "@veta/frontend/store/authSlice";
import { servicesApi } from "@veta/frontend/store/servicesApi";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vite-plus/test";

const sampleData = {
  totalSymbols: 5,
  avgDays: 6,
  minDays: 2,
  queriedAt: Date.now(),
  symbols: [],
};

const queryOptions = vi.hoisted(() => ({ lastSkip: undefined as boolean | undefined }));

vi.mock("../../store/servicesApi", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../store/servicesApi")>();
  return {
    ...original,
    useGetDataDepthQuery: (_arg: unknown, options?: { skip?: boolean }) => {
      queryOptions.lastSkip = options?.skip;
      return { data: sampleData, isLoading: false };
    },
  };
});

function makeStore(signedIn = true) {
  const store = configureStore({
    reducer: { auth: authSlice.reducer, [servicesApi.reducerPath]: servicesApi.reducer },
    middleware: (m) => m().concat(servicesApi.middleware),
  });
  if (signedIn)
    store.dispatch(setUser({ id: "u1", name: "U", role: "trader", avatar_emoji: "🙂" }));
  return store;
}

function StateProbe() {
  const { isOpen } = useDrawers();
  return <div data-testid="probe">{String(isOpen(DATA_DEPTH_DRAWER_ID))}</div>;
}

function renderIndicator(signedIn = true) {
  return render(
    <Provider store={makeStore(signedIn)}>
      <DrawersProvider>
        <DataDepthIndicator />
        <StateProbe />
      </DrawersProvider>
    </Provider>
  );
}

describe("DataDepthIndicator", () => {
  it("does not poll data depth before anyone signs in", () => {
    renderIndicator(false);
    expect(queryOptions.lastSkip).toBe(true);
  });

  it("polls data depth once signed in", () => {
    renderIndicator();
    expect(queryOptions.lastSkip).toBe(false);
  });

  it("renders summary text from the data depth response", () => {
    renderIndicator();
    expect(screen.getByText(/Market Data/)).toBeInTheDocument();
    expect(screen.getByText(/5 sym/)).toBeInTheDocument();
  });

  it("clicking the indicator toggles the data-depth drawer", () => {
    renderIndicator();
    expect(screen.getByTestId("probe")).toHaveTextContent(/^false$/);

    fireEvent.click(screen.getByTestId("data-depth"));
    expect(screen.getByTestId("probe")).toHaveTextContent(/^true$/);

    fireEvent.click(screen.getByTestId("data-depth"));
    expect(screen.getByTestId("probe")).toHaveTextContent(/^false$/);
  });

  it("sets aria-pressed when the drawer is open", () => {
    renderIndicator();
    const btn = screen.getByTestId("data-depth");
    expect(btn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });
});
