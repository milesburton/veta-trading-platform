import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { PluginStrategyParams } from "../PluginStrategyParams";

describe("PluginStrategyParams", () => {
  it("renders a field for every catalogue parameter with its default", () => {
    render(<PluginStrategyParams strategy="PEG" inputs={{}} errors={[]} onChange={() => {}} />);
    expect(screen.getByText("Pegged Params")).toBeTruthy();
    expect((screen.getByTestId("param-pegType") as HTMLSelectElement).value).toBe("MID");
    expect((screen.getByTestId("param-offsetBps") as HTMLInputElement).value).toBe("0");
    expect(screen.getByLabelText("Reprice every (s)")).toBeTruthy();
  });

  it("reports edits with the strategy-scoped key", () => {
    const onChange = vi.fn();
    render(<PluginStrategyParams strategy="STOP" inputs={{}} errors={[]} onChange={onChange} />);
    fireEvent.change(screen.getByTestId("param-stopPrice"), { target: { value: "182.5" } });
    expect(onChange).toHaveBeenCalledWith("STOP.stopPrice", "182.5");
  });

  it("upper-cases a symbol parameter as it is typed", () => {
    const onChange = vi.fn();
    render(<PluginStrategyParams strategy="PAIRS" inputs={{}} errors={[]} onChange={onChange} />);
    const field = screen.getByTestId("param-pairSymbol") as HTMLInputElement;
    expect(field.type).toBe("text");
    fireEvent.change(field, { target: { value: "msft" } });
    expect(onChange).toHaveBeenCalledWith("PAIRS.pairSymbol", "MSFT");
  });

  it("takes basket legs as text across the full width", () => {
    const onChange = vi.fn();
    render(<PluginStrategyParams strategy="BASKET" inputs={{}} errors={[]} onChange={onChange} />);
    const field = screen.getByTestId("param-legs") as HTMLInputElement;
    expect(field.placeholder).toBe("MSFT:BUY:200, GOOGL:SELL:50");
    expect(field.parentElement?.className).toContain("col-span-2");
    fireEvent.change(field, { target: { value: "MSFT:BUY:200" } });
    expect(onChange).toHaveBeenCalledWith("BASKET.legs", "MSFT:BUY:200");
  });

  it("shows validation errors", () => {
    render(
      <PluginStrategyParams
        strategy="STOP"
        inputs={{}}
        errors={["Stop price: required"]}
        onChange={() => {}}
      />
    );
    expect(screen.getByRole("alert").textContent).toContain("Stop price: required");
  });
});
