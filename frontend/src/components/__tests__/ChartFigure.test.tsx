import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChartFigure } from "../ChartFigure.tsx";

type Point = { tenor: string; yield: number | null };

const rows: Point[] = [
  { tenor: "2Y", yield: 4.1 },
  { tenor: "10Y", yield: null },
];
const columns = [
  { label: "Tenor", value: (r: Point) => r.tenor },
  { label: "Yield %", value: (r: Point) => r.yield },
];

describe("ChartFigure", () => {
  it("names the chart and shows it by default", () => {
    render(
      <ChartFigure title="Yield curve" columns={columns} rows={rows}>
        <div>chart body</div>
      </ChartFigure>
    );
    expect(screen.getByRole("figure", { name: "Yield curve" })).toBeInTheDocument();
    expect(screen.getByText("chart body")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("swaps the chart for a data table and back", () => {
    render(
      <ChartFigure title="Yield curve" columns={columns} rows={rows}>
        <div>chart body</div>
      </ChartFigure>
    );
    const toggle = screen.getByRole("button", { name: "Show Yield curve as a table" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const table = screen.getByRole("table", { name: "Yield curve, data table" });
    expect(table).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Tenor",
      "Yield %",
    ]);
    expect(screen.getByText("4.1")).toBeInTheDocument();
    expect(screen.getByText("n/a")).toBeInTheDocument();
    expect(screen.getByText("chart body").parentElement).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(toggle);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("chart body").parentElement).toHaveAttribute("aria-hidden", "false");
  });

  it("says so when there is no data", () => {
    render(
      <ChartFigure title="Empty" columns={columns} rows={[]}>
        <div />
      </ChartFigure>
    );
    fireEvent.click(screen.getByRole("button", { name: "Show Empty as a table" }));
    expect(screen.getByText("No data")).toBeInTheDocument();
  });

  it("hides the chart drawing and legend from screen readers, also when they render later", async () => {
    const { rerender } = render(
      <ChartFigure title="Yield curve" columns={columns} rows={rows}>
        <svg className="recharts-surface" />
      </ChartFigure>
    );
    expect(document.querySelector("svg.recharts-surface")).toHaveAttribute("aria-hidden", "true");
    rerender(
      <ChartFigure title="Yield curve" columns={columns} rows={rows}>
        <svg className="recharts-surface" />
        <div className="recharts-legend-wrapper">legend</div>
      </ChartFigure>
    );
    await waitFor(() =>
      expect(document.querySelector(".recharts-legend-wrapper")).toHaveAttribute(
        "aria-hidden",
        "true"
      )
    );
  });
  it("hides hover tooltips on Escape until the pointer leaves", () => {
    render(
      <ChartFigure title="Yield curve" columns={columns} rows={rows}>
        <div>chart body</div>
      </ChartFigure>
    );
    const figure = screen.getByRole("figure", { name: "Yield curve" });
    fireEvent.pointerEnter(figure);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(figure).toHaveAttribute("data-tooltips", "hidden");
    fireEvent.pointerLeave(figure);
    expect(figure).not.toHaveAttribute("data-tooltips");
  });
});
