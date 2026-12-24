import type { ChatMessage, ConversationSummary } from "@veta/frontend/types/deskChat.ts";

/** Roles that can post axes, as the chat service allows. */
export const AXE_ROLES = new Set(["trader", "sales", "desk-head", "admin"]);
/** Roles that see the compliance view. */
export const COMPLIANCE_ROLES = new Set(["compliance", "admin"]);

export const AXE_SIDE = { buy: "Desk buys", sell: "Desk sells" } as const;

/** HH:MM in UTC, as the compliance record keeps it. */
export const clock = (ms: number): string => new Date(ms).toISOString().slice(11, 16);

/** Date and time in UTC, for the compliance view. */
export const stamp = (ms: number): string =>
  new Date(ms).toISOString().slice(0, 19).replace("T", " ");

export const lastSeq = (messages: ChatMessage[]): number => messages.at(-1)?.seq ?? 0;

/** The other people in a conversation who are online. */
export const othersOnline = (c: ConversationSummary, userId: string | undefined): number =>
  c.members.filter((m) => m.id !== userId && c.online[m.id]).length;

export const preview = (c: ConversationSummary): string =>
  c.last ? `${c.last.senderName}: ${c.last.body}` : "No messages yet";

export const CHAT_BUTTON =
  "rounded bg-blue-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-600 disabled:opacity-50";
