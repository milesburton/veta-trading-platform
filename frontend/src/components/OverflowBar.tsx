import { useSignal } from "@preact/signals-react";
import type { ReactNode } from "react";
import { Children, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface OverflowBarProps {
  children: ReactNode;
  className?: string;
  menuLabel?: string;
  menuClassName?: string;
  testId?: string;
}

function BurgerIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
      <path d="M2 4h12v1.6H2zm0 3.2h12v1.6H2zm0 3.2h12v1.6H2z" />
    </svg>
  );
}

const BURGER_RESERVE_PX = 40;

/** Live width, or the last width seen while the item was shown. */
function measureItem(el: HTMLElement | null, cache: WeakMap<HTMLElement, number>): number {
  if (!el) return 0;
  const live = el.offsetWidth;
  if (live > 0) cache.set(el, live);
  return live > 0 ? live : (cache.get(el) ?? 0);
}

/** How many leading items fit in `available` px after `reserved` px. */
function countFitting(widths: number[], gap: number, available: number, reserved: number) {
  let used = reserved;
  let fit = 0;
  for (const [index, w] of widths.entries()) {
    used += w + (index > 0 ? gap : 0);
    if (used > available) break;
    fit += 1;
  }
  return fit;
}

/** Items to show: all if they fit, otherwise as many as fit beside the menu button. */
export function fitCount(widths: number[], gap: number, available: number, burger: number) {
  const all = countFitting(widths, gap, available, 0);
  return all < widths.length ? countFitting(widths, gap, available, burger) : all;
}

export function OverflowBar({
  children,
  className = "",
  menuLabel = "More",
  menuClassName = "",
  testId,
}: OverflowBarProps) {
  const items = Children.toArray(children);
  const visibleCount = useSignal(items.length);
  const menuOpen = useSignal(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const widthCache = useRef<WeakMap<HTMLElement, number>>(new WeakMap());
  const burgerRef = useRef<HTMLButtonElement>(null);

  // oxlint-disable react/exhaustive-deps -- re-measure when the child set changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    function recompute() {
      const c = containerRef.current;
      if (!c) return;
      const gap = Number.parseFloat(getComputedStyle(c).columnGap) || 0;
      const measured = itemRefs.current.map((el) => measureItem(el, widthCache.current));
      const reserve = (burgerRef.current?.offsetWidth || BURGER_RESERVE_PX) + gap;
      visibleCount.value = fitCount(measured, gap, c.clientWidth, reserve);
    }

    // Next frame: hiding items resizes them, which would re-enter the observer in one frame.
    let frame = 0;
    const obs = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(recompute);
    });
    obs.observe(container);
    // Items change width too (a readout filling in), not only the bar.
    for (const el of itemRefs.current) if (el) obs.observe(el);
    recompute();
    return () => {
      cancelAnimationFrame(frame);
      obs.disconnect();
    };
  }, [items.length, visibleCount]);
  // oxlint-enable react/exhaustive-deps

  useEffect(() => {
    if (!menuOpen.value) return;
    function handleDown(e: MouseEvent) {
      const target = e.target as Element;
      // A press inside the menu is not an outside click: let the item's click run.
      if (burgerRef.current?.contains(target) || target.closest?.("[data-overflow-menu]")) return;
      menuOpen.value = false;
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") menuOpen.value = false;
    }
    document.addEventListener("mousedown", handleDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen.value, menuOpen]);

  const shown = Math.min(visibleCount.value, items.length);
  const overflowing = items.length - shown;

  function menuStyle(): React.CSSProperties {
    if (!burgerRef.current) return { top: 0, right: 0 };
    const r = burgerRef.current.getBoundingClientRect();
    return {
      position: "fixed",
      top: r.bottom + 4,
      right: globalThis.innerWidth - r.right,
      zIndex: 9999,
    };
  }

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      data-managed-overflow="true"
      className={`flex items-center min-w-0 overflow-hidden ${className}`}
    >
      {items.map((child, i) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- stable child order driven by parent
          key={i}
          ref={(el) => {
            itemRefs.current[i] = el;
          }}
          data-ov-item={i}
          className={`flex items-center shrink-0 ${i >= shown ? "hidden" : ""}`}
        >
          {child}
        </div>
      ))}

      {overflowing > 0 && (
        <>
          <button
            ref={burgerRef}
            type="button"
            data-testid={testId ? `${testId}-burger` : "overflow-burger"}
            aria-haspopup="menu"
            aria-expanded={menuOpen.value}
            aria-label={menuLabel}
            title={menuLabel}
            onClick={() => {
              menuOpen.value = !menuOpen.value;
            }}
            className="flex items-center justify-center shrink-0 ml-1 px-1.5 py-1 rounded border border-divider bg-panel/60 text-label hover:bg-divider/60 hover:border-muted hover:text-default transition-all"
          >
            <BurgerIcon />
          </button>

          {menuOpen.value &&
            createPortal(
              <div
                role="menu"
                data-overflow-menu
                aria-label={menuLabel}
                style={menuStyle()}
                onClickCapture={() => {
                  // Deferred: closing now unmounts the item before its own click runs.
                  setTimeout(() => {
                    menuOpen.value = false;
                  }, 0);
                }}
                className={`flex flex-col items-stretch gap-1 bg-surface border border-divider rounded shadow-xl p-2 min-w-[180px] ${menuClassName}`}
              >
                {items.slice(shown)}
              </div>,
              document.body
            )}
        </>
      )}
    </div>
  );
}
