import { describe, expect, it, vi } from "vite-plus/test";
import { isActivationKey, keyActivate } from "../keyActivate.ts";

function keyEvent(key: string, sameTarget = true) {
  const el = {};
  return {
    key,
    target: el,
    currentTarget: sameTarget ? el : {},
    preventDefault: vi.fn(),
  } as unknown as React.KeyboardEvent;
}

describe("keyActivate", () => {
  it("is focusable", () => {
    expect(keyActivate(() => {}).tabIndex).toBe(0);
  });

  it("runs the action on Enter and Space", () => {
    const action = vi.fn();
    const { onKeyDown } = keyActivate(action);
    onKeyDown(keyEvent("Enter"));
    onKeyDown(keyEvent(" "));
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("ignores other keys and keys from nested controls", () => {
    const action = vi.fn();
    const { onKeyDown } = keyActivate(action);
    onKeyDown(keyEvent("a"));
    onKeyDown(keyEvent("Enter", false));
    expect(action).not.toHaveBeenCalled();
  });

  it("recognises activation keys", () => {
    expect(isActivationKey("Enter")).toBe(true);
    expect(isActivationKey(" ")).toBe(true);
    expect(isActivationKey("Escape")).toBe(false);
  });
});
