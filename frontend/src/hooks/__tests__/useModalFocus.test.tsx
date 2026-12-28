import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { useModalFocus, wrapTarget } from "../useModalFocus.ts";

function Dialog() {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref);
  return (
    <div ref={ref} role="dialog" tabIndex={-1}>
      <button type="button">first</button>
      <button type="button">last</button>
    </div>
  );
}

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)}>
        toggle
      </button>
      {open && <Dialog />}
    </>
  );
}

describe("useModalFocus", () => {
  it("focuses the first control on open and restores focus on close", () => {
    render(<Harness />);
    const toggle = screen.getByText("toggle");
    toggle.focus();
    fireEvent.click(toggle);
    expect(document.activeElement).toBe(screen.getByText("first"));
    fireEvent.click(toggle);
    expect(document.activeElement).toBe(toggle);
  });

  it("wraps Tab from the last control to the first, and Shift+Tab back", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("toggle"));
    const first = screen.getByText("first");
    const last = screen.getByText("last");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe("wrapTarget", () => {
  it("returns null away from the edges and for an empty dialog", () => {
    const a = document.createElement("button");
    const b = document.createElement("button");
    const c = document.createElement("button");
    expect(wrapTarget([a, b, c], b, false)).toBeNull();
    expect(wrapTarget([], null, false)).toBeNull();
    expect(wrapTarget([a, b, c], c, false)).toBe(a);
    expect(wrapTarget([a, b, c], a, true)).toBe(c);
  });
});
