import { useSignal } from "@preact/signals-react";
import { useRef } from "react";

/** Drag handler for a column's resize grip: widths go through `onResize`, at least 40px. */
export function useColumnResize(
  getWidth: (key: string) => number,
  onResize: (key: string, width: number) => void
): (e: React.MouseEvent, key: string) => void {
  const dragKey = useSignal<string | null>(null);
  const startX = useRef(0);
  const startW = useRef(0);

  return function startColResize(e: React.MouseEvent, key: string) {
    e.preventDefault();
    dragKey.value = key;
    startX.current = e.clientX;
    startW.current = getWidth(key);

    function onMove(me: MouseEvent) {
      onResize(dragKey.value ?? key, Math.max(40, startW.current + me.clientX - startX.current));
    }
    function onUp() {
      dragKey.value = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };
}
