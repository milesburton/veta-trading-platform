import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DrawersProvider, useDrawers } from "@veta/frontend/components/drawers/DrawersContext";
import { LOGS_DRAWER_ID, LogsDrawer } from "@veta/frontend/components/drawers/LogsDrawer";
import type { LogQueryParams, LogQueryResponse } from "@veta/frontend/store/gatewayApi";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

function Opener() {
  const { open } = useDrawers();
  useEffect(() => {
    open(LOGS_DRAWER_ID);
  }, [open]);
  return null;
}

const logsHolder = vi.hoisted(() => ({
  data: undefined as LogQueryResponse | undefined,
  error: null as unknown,
  isFetching: false,
  lastParams: null as LogQueryParams | null,
}));
const refetchMock = vi.hoisted(() => vi.fn());

vi.mock("../../../store/gatewayApi.ts", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useQueryLogsQuery: (params: LogQueryParams) => {
      logsHolder.lastParams = params;
      return {
        data: logsHolder.data,
        isFetching: logsHolder.isFetching,
        error: logsHolder.error,
        refetch: refetchMock,
      };
    },
  };
});

const sampleResponse: LogQueryResponse = {
  lines: [
    {
      ts: 1_700_000_000_000,
      service: "oms",
      level: "info",
      message: "validated order",
      raw: "{...}",
    },
    {
      ts: 1_700_000_001_000,
      service: "risk-engine",
      level: "warn",
      message: "fat-finger threshold breached",
      raw: "{...}",
    },
  ],
  source: "ring-buffer",
  lokiConfigured: false,
  ringSize: 2000,
};

const renderDrawer = () =>
  render(
    <DrawersProvider>
      <Opener />
      <LogsDrawer />
    </DrawersProvider>
  );

describe("LogsDrawer", () => {
  it("loads recent logs and renders them when opened", () => {
    logsHolder.data = sampleResponse;
    renderDrawer();
    expect(screen.getAllByTestId("logs-row")).toHaveLength(2);
    expect(screen.getByText(/validated order/)).toBeInTheDocument();
    expect(screen.getByText(/fat-finger threshold breached/)).toBeInTheDocument();
  });

  it("re-queries with the chosen service filter", async () => {
    logsHolder.data = sampleResponse;
    renderDrawer();
    expect(screen.getAllByTestId("logs-row")).toHaveLength(2);

    fireEvent.change(screen.getByTestId("logs-service"), { target: { value: "oms" } });

    await waitFor(() => {
      expect(logsHolder.lastParams?.service).toBe("oms");
    });
  });

  it("shows the ring-buffer hint when Loki is unavailable", () => {
    logsHolder.data = sampleResponse;
    renderDrawer();
    expect(screen.getByText(/Loki unavailable/i)).toBeInTheDocument();
  });
});

describe("LogsDrawer error handling and filters", () => {
  it("shows the HTTP status when the query is rejected", () => {
    logsHolder.data = undefined;
    logsHolder.error = { status: 503 };
    renderDrawer();
    expect(screen.getByText(/HTTP 503/)).toBeInTheDocument();
    expect(screen.queryAllByTestId("logs-row")).toHaveLength(0);
  });

  it("shows the failure message when the request throws", () => {
    logsHolder.data = undefined;
    logsHolder.error = new Error("network down");
    renderDrawer();
    expect(screen.getByText(/network down/)).toBeInTheDocument();
  });

  it("re-queries with the chosen level and window", async () => {
    logsHolder.data = sampleResponse;
    logsHolder.error = null;
    renderDrawer();
    expect(screen.getAllByTestId("logs-row")).toHaveLength(2);

    fireEvent.change(screen.getByTestId("logs-level"), { target: { value: "warn" } });
    await waitFor(() => expect(logsHolder.lastParams?.level).toBe("warn"));

    fireEvent.click(screen.getByRole("button", { name: "1h" }));
    await waitFor(() => expect(logsHolder.lastParams?.since).toBe("1h"));
  });

  it("debounces the search box and sends the trimmed query", async () => {
    logsHolder.data = sampleResponse;
    logsHolder.error = null;
    renderDrawer();
    expect(screen.getAllByTestId("logs-row")).toHaveLength(2);

    fireEvent.input(screen.getByTestId("logs-search"), { target: { value: "  fat finger " } });
    await waitFor(() => expect(logsHolder.lastParams?.q).toBe("fat finger"), { timeout: 2000 });
  });

  it("calls refetch on demand", () => {
    logsHolder.data = sampleResponse;
    logsHolder.error = null;
    refetchMock.mockReset();
    renderDrawer();
    expect(screen.getAllByTestId("logs-row")).toHaveLength(2);
    fireEvent.click(screen.getByTestId("logs-refresh"));
    expect(refetchMock).toHaveBeenCalled();
  });
});
