import { useSignal } from "@preact/signals-react";
import { useCallback, useEffect, useRef } from "react";

/**
 * An element's content size, kept up to date by a ResizeObserver. Attach the returned
 * `ref`; it re-observes whenever the element mounts again (e.g. after a view switch).
 */
export function useElementSize(): {
  ref: (el: HTMLElement | null) => void;
  width: number;
  height: number;
} {
  const size = useSignal({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);

  const ref = useCallback(
    (el: HTMLElement | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!el) return;
      observer.current = new ResizeObserver((entries) => {
        const { width, height } = entries[0].contentRect;
        size.value = { width, height };
      });
      observer.current.observe(el);
    },
    [size]
  );

  useEffect(() => () => observer.current?.disconnect(), []);
  return { ref, ...size.value };
}
