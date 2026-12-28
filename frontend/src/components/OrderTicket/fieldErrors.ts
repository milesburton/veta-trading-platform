import type { Diagnostic } from "@veta/frontend/domain/ticket/ticketTypes.ts";

/** The ticket's message box, which lists every warning and error. */
export const TICKET_MESSAGES_ID = "order-ticket-messages";

/**
 * Marks a field invalid and points it at the message box when an error names it,
 * so a screen reader says what is wrong on reaching the field (WCAG 3.3.1).
 */
export function fieldErrorProps(errors: readonly Diagnostic[], field: string) {
  return errors.some((d) => d.field === field)
    ? { "aria-invalid": true as const, "aria-describedby": TICKET_MESSAGES_ID }
    : {};
}
