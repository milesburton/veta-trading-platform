import { useEscapeKey } from "@veta/frontend/hooks/useEscapeToClose.ts";
import { useModalFocus } from "@veta/frontend/hooks/useModalFocus.ts";
import { type HTMLAttributes, useRef } from "react";

const noop = () => {};

/**
 * The focusable box of a modal dialog. Mount it only while the dialog is
 * open: it takes focus, keeps Tab inside, returns focus on unmount and,
 * when onEscape is given, closes on Escape (WCAG 2.1.1, 2.4.3).
 */
export function ModalFocusScope({
  onEscape,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { onEscape?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref);
  useEscapeKey(onEscape !== undefined, onEscape ?? noop);
  return (
    <div ref={ref} tabIndex={-1} {...rest}>
      {children}
    </div>
  );
}
