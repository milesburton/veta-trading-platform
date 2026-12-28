import { type RefObject, useEffect } from "react";

const STAMPS = ".flexlayout__layout_tab_stamps";

function markInert(layout: Element): void {
  for (const el of layout.querySelectorAll(`:scope > ${STAMPS}`)) el.setAttribute("inert", "");
}

/**
 * flexlayout keeps off-screen copies of every tab button as drag images.
 * They hold real buttons, so Tab would land on invisible duplicates
 * (WCAG 2.4.3). Marking the container inert keeps it rendered for drag
 * images but out of the focus order and the accessibility tree.
 */
export function useInertTabStamps(containerRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const layout = containerRef.current?.querySelector(".flexlayout__layout");
    if (!layout) return;
    markInert(layout);
    const observer = new MutationObserver(() => markInert(layout));
    observer.observe(layout, { childList: true });
    return () => observer.disconnect();
  }, [containerRef]);
}
