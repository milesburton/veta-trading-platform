import type { Diagnostic } from "@veta/frontend/domain/ticket/ticketTypes.ts";
import { describe, expect, it } from "vite-plus/test";
import { fieldErrorProps, TICKET_MESSAGES_ID } from "../fieldErrors.ts";

const error = (field: string): Diagnostic => ({
  field,
  severity: "error",
  message: "Too large",
  ruleId: "max-qty",
});

describe("fieldErrorProps", () => {
  it("marks the named field invalid and links the messages", () => {
    expect(fieldErrorProps([error("quantity")], "quantity")).toEqual({
      "aria-invalid": true,
      "aria-describedby": TICKET_MESSAGES_ID,
    });
  });

  it("leaves other fields alone", () => {
    expect(fieldErrorProps([error("quantity")], "limitPrice")).toEqual({});
  });
});
