import { render, screen } from "@testing-library/react";
import { ServiceRow } from "@veta/frontend/components/ServiceRow";
import { StatusDot } from "@veta/frontend/components/StatusDot";
import type { ServiceHealth } from "@veta/frontend/types";
import { describe, expect, it } from "vite-plus/test";

function makeSvc(overrides: Partial<ServiceHealth> = {}): ServiceHealth {
  return {
    name: "oms",
    url: "http://localhost:8080",
    state: "ok",
    version: "1.2.3",
    meta: {},
    lastChecked: null,
    ...overrides,
  };
}

describe("StatusDot", () => {
  it("renders expected state classes", () => {
    const { rerender, container } = render(<StatusDot state="ok" className="extra" />);
    expect(container.firstChild).toHaveClass("bg-emerald-400", "extra");

    rerender(<StatusDot state="error" />);
    expect(container.firstChild).toHaveClass("bg-red-500");

    rerender(<StatusDot state="unknown" />);
    expect(container.firstChild).toHaveClass("border-muted");
  });

  it("gives every state a distinct shape, not just a colour (WCAG 1.4.1)", () => {
    const shapeOf = (state: "ok" | "warn" | "error" | "starting" | "unknown") => {
      const { container, unmount } = render(<StatusDot state={state} />);
      const el = container.firstChild as HTMLElement;
      const shape = [
        el.classList.contains("rounded-full") ? "round" : "square",
        el.classList.contains("rotate-45") ? "diamond" : "",
        el.classList.contains("border") ? "hollow" : "filled",
        el.classList.contains("animate-pulse") ? "pulse" : "",
      ].join("-");
      unmount();
      return shape;
    };
    const shapes = (["ok", "warn", "error", "starting", "unknown"] as const).map(shapeOf);
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it("exposes its state as text", () => {
    const { container } = render(<StatusDot state="warn" />);
    expect(container.firstChild).toHaveAttribute("aria-label", "Warning");
    expect(container.firstChild).toHaveAttribute("title", "Warning");
  });
});

describe("ServiceRow", () => {
  it("renders link, metadata, and ok state", () => {
    render(
      <table>
        <tbody>
          <ServiceRow
            svc={makeSvc({
              link: "https://example.test",
              meta: { env: "prod" },
            })}
          />
        </tbody>
      </table>
    );

    const link = screen.getByRole("link", { name: "oms" });
    expect(link).toHaveAttribute("href", "https://example.test");
    expect(screen.getByText("ok")).toBeInTheDocument();
    expect(screen.getByText("1.2.3")).toBeInTheDocument();
    expect(screen.getByText("env: prod")).toBeInTheDocument();
  });

  it("shows unavailable for optional service in error state", () => {
    const { container } = render(
      <table>
        <tbody>
          <ServiceRow svc={makeSvc({ optional: true, state: "error" })} />
        </tbody>
      </table>
    );

    expect(screen.getByRole("row")).toHaveClass("opacity-40");
    expect(screen.getByText("unavailable")).toBeInTheDocument();

    const dot = container.querySelector("span.inline-block");
    expect(dot).toHaveClass("border-muted");
  });

  it("falls back to lastChecked time or dash", () => {
    // 2023-11-14T22:13:20.000Z = 1_700_000_000_000ms
    const { rerender } = render(
      <table>
        <tbody>
          <ServiceRow svc={makeSvc({ meta: {}, lastChecked: 1_700_000_000_000 })} />
        </tbody>
      </table>
    );
    expect(screen.getByText("22:13:20 UTC")).toBeInTheDocument();

    rerender(
      <table>
        <tbody>
          <ServiceRow svc={makeSvc({ meta: {}, lastChecked: null })} />
        </tbody>
      </table>
    );
    expect(screen.getByText("n/a")).toBeInTheDocument();
  });
});
