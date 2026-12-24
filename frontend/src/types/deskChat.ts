import type { RatesProduct, TradeSide } from "@veta/frontend/types/ratesBook.ts";

export interface ChatMember {
  id: string;
  name: string;
  role: string;
  firm?: string | null;
}

export type ConversationKind = "direct" | "group" | "rfq";
export type MessageKind = "text" | "quote" | "axe" | "system";

/** A dealer's axe: `side` is the dealer's, so "buy" means the dealer buys. */
export interface ChatAxe {
  product: RatesProduct;
  side: TradeSide;
  description: string;
  size?: string;
  level?: string;
  note?: string;
}

export interface ChatQuote {
  product: RatesProduct;
  side?: TradeSide;
  description: string;
}

export interface ChatMessage {
  messageId: string;
  conversationId: string;
  seq: number;
  senderId: string;
  senderName: string;
  senderRole: string;
  kind: MessageKind;
  body: string;
  axe?: ChatAxe;
  quote?: ChatQuote;
  rfqId?: string;
  sentAt: number;
  prevHash: string;
  hash: string;
}

export interface Conversation {
  conversationId: string;
  kind: ConversationKind;
  title: string;
  members: ChatMember[];
  rfqId?: string;
  createdBy: string;
  createdAt: number;
  state: "OPEN";
}

export interface ConversationSummary extends Conversation {
  last: ChatMessage | null;
  unread: number;
  online: Record<string, boolean>;
}

export interface Receipt {
  id: string;
  name: string;
  seq: number;
}

export interface ConversationThread {
  conversation: Conversation;
  messages: ChatMessage[];
  receipts: Receipt[];
  online: Record<string, boolean>;
}

export interface NewConversation {
  kind: "direct" | "group";
  members: string[];
  title?: string;
}

export interface NewChatMessage {
  conversationId: string;
  body: string;
  kind?: "text" | "axe";
  axe?: Pick<ChatAxe, "product" | "side" | "size" | "level" | "note">;
}

export interface ComplianceSearch {
  q?: string;
  userId?: string;
  conversationId?: string;
  from?: number;
  to?: number;
  limit?: number;
}

export interface ChainBreak {
  conversationId: string;
  seq: number;
  problem: string;
}

export interface ChainCheck {
  conversations: number;
  messages: number;
  breaks: ChainBreak[];
  verifiedAt: number;
}
