import { useSignal } from "@preact/signals-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  label: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}

export interface ContextMenuSeparator {
  separator: true;
  label?: string;
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

interface ContextMenuProps {
  items: ContextMenuEntry[];
  x: number;
  y: number;
  onClose: () => void;
}

function isSeparator(e: ContextMenuEntry): e is ContextMenuSeparator {
  return "separator" in e;
}

export function ContextMenu({ items, x, y, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Clamp position so menu doesn't overflow viewport
  const vw = globalThis.innerWidth;
  const vh = globalThis.innerHeight;
  const menuW = 200;
  const menuH = items.length * 30 + 16; // rough estimate
  const left = Math.min(x, vw - menuW - 8);
  const top = Math.min(y, vh - menuH - 8);

  useEffect(() => {
    function handleDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("mousedown", handleDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  function focusableItems(): HTMLButtonElement[] {
    return Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)'
      ) ?? []
    );
  }

  function handleMenuKeyDown(e: React.KeyboardEvent) {
    const btns = focusableItems();
    const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      btns[(idx + 1) % btns.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      btns[(idx - 1 + btns.length) % btns.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      btns[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      btns[btns.length - 1]?.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      onClose();
    }
  }

  // Move focus into the first menu item when the menu opens.
  useEffect(() => {
    menuRef.current
      ?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')
      ?.focus();
  }, []);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Context menu"
      tabIndex={-1}
      style={{ top, left }}
      className="fixed z-[9999] min-w-[180px] max-w-[240px] bg-surface border border-divider rounded shadow-2xl py-1 text-xs select-none"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleMenuKeyDown}
    >
      {items.map((entry, i) => {
        if (isSeparator(entry)) {
          return (
            <div key={`sep-${entry.label ?? i}`} className="flex items-center gap-2 my-1">
              {entry.label && (
                <span className="text-[9px] text-subtle uppercase tracking-wider pl-3 whitespace-nowrap">
                  {entry.label}
                </span>
              )}
              <div className="flex-1 h-px bg-panel mr-2" />
            </div>
          );
        }
        return (
          <button
            key={entry.label}
            role="menuitem"
            type="button"
            disabled={entry.disabled}
            title={entry.title}
            onClick={() => {
              if (!entry.disabled) {
                entry.onClick();
                onClose();
              }
            }}
            className={`w-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors ${
              entry.disabled
                ? "opacity-40 cursor-not-allowed text-muted"
                : entry.danger
                  ? "text-red-400 hover:bg-red-950/60 cursor-pointer"
                  : "text-default hover:bg-panel cursor-pointer"
            }`}
          >
            {entry.icon && (
              <span className="w-4 text-center shrink-0 text-muted" aria-hidden="true">
                {entry.icon}
              </span>
            )}
            <span className="flex-1">{entry.label}</span>
            {entry.shortcut && (
              <span className="text-[9px] text-subtle tabular-nums">{entry.shortcut}</span>
            )}
          </button>
        );
      })}
    </div>,
    document.body
  );
}

/** Hook for managing context menu state with signals */
export function useContextMenu() {
  const menu = useSignal<{
    x: number;
    y: number;
    items: ContextMenuEntry[];
  } | null>(null);

  return {
    menu,
    openMenu(e: React.MouseEvent, items: ContextMenuEntry[]) {
      e.preventDefault();
      e.stopPropagation();
      menu.value = { x: e.clientX, y: e.clientY, items };
    },
    closeMenu() {
      menu.value = null;
    },
  };
}
