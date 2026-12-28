import { type ReactNode, useRef } from "react";
import { useInertTabStamps } from "./useInertTabStamps.ts";

/** Wrapper for the flexlayout Layout that keeps its drag images inert. */
export function LayoutRoot({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useInertTabStamps(ref);
  return (
    <div ref={ref} className="h-full w-full relative">
      {children}
    </div>
  );
}
