import { useAppDispatch, useAppSelector } from "@veta/frontend/store/hooks.ts";
import { saveUiPrefs, setReduceMotion } from "@veta/frontend/store/uiSlice.ts";
import { useEffect, useState } from "react";

/** Header switch that stops pulsing, flashing and fades (WCAG 2.2.2, 2.3.3). */
export function MotionToggle() {
  const dispatch = useAppDispatch();
  const reduce = useAppSelector((s) => s.ui.reduceMotion);
  return (
    <button
      type="button"
      data-testid="reduce-motion-toggle"
      aria-pressed={reduce}
      title="Stop pulsing and flashing effects"
      onClick={() => {
        dispatch(setReduceMotion(!reduce));
        dispatch(saveUiPrefs());
      }}
      className={`flex items-center gap-1 text-[11px] transition-colors ${
        reduce ? "text-sky-400" : "text-label hover:text-secondary"
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
        <path d="M5 3h2v10H5V3Zm4 0h2v10H9V3Z" />
      </svg>
      <span>Reduce motion</span>
    </button>
  );
}

const OS_QUERY = "(prefers-reduced-motion: reduce)";

/** Whether the operating system asks for reduced motion, kept up to date. */
function useOsReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => globalThis.matchMedia?.(OS_QUERY).matches ?? false);
  useEffect(() => {
    const query = globalThis.matchMedia?.(OS_QUERY);
    if (!query) return;
    const onChange = () => setReduce(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduce;
}

/** Marks the page so the reduced-motion rule in index.css applies (OS setting or toggle). */
export function MotionPreference() {
  const chosen = useAppSelector((s) => s.ui.reduceMotion);
  const reduce = useOsReducedMotion() || chosen;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-reduce-motion", reduce);
  }, [reduce]);
  return null;
}
