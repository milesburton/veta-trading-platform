import type { Pool } from "#veta/db";
import {
  type ChatMessage,
  type Conversation,
  chain,
  matches,
  type NewMessage,
  type SearchFilter,
} from "./chat.ts";
import { createInMemoryRfqStore, createPgRfqStore, type RfqStoreOps } from "./rfq-store.ts";

export interface ChatStore {
  conversations: RfqStoreOps<Conversation>;
  /** Appends a message, chained to the conversation's last one. */
  append(m: NewMessage): Promise<ChatMessage>;
  messages(conversationId: string, afterSeq: number, limit: number): Promise<ChatMessage[]>;
  last(conversationId: string): Promise<ChatMessage | undefined>;
  unread(conversationId: string, userId: string, afterSeq: number): Promise<number>;
  search(filter: SearchFilter): Promise<ChatMessage[]>;
  /** Every message of every conversation, in conversation and seq order, for verification. */
  all(): Promise<ChatMessage[]>;
  reads(conversationId: string): Promise<Record<string, number>>;
  markRead(conversationId: string, userId: string, seq: number): Promise<void>;
}

/** Runs appends to one conversation one at a time, so its chain cannot fork. */
function serialised(): <T>(key: string, f: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return (key, f) => {
    const run = (tails.get(key) ?? Promise.resolve()).catch(() => {}).then(f);
    tails.set(key, run);
    return run;
  };
}

export function createInMemoryChatStore(): ChatStore {
  const log: ChatMessage[] = [];
  const readMap = new Map<string, Record<string, number>>();
  const inConversation = (id: string) => log.filter((m) => m.conversationId === id);
  const once = serialised();
  return {
    conversations: createInMemoryRfqStore<Conversation>(),
    append: (m) =>
      once(m.conversationId, async () => {
        const next = chain(inConversation(m.conversationId).at(-1), m);
        log.push(next);
        return next;
      }),
    messages: async (id, after, limit) =>
      inConversation(id)
        .filter((m) => m.seq > after)
        .slice(-limit),
    last: async (id) => inConversation(id).at(-1),
    unread: async (id, userId, after) =>
      inConversation(id).filter((m) => m.seq > after && m.senderId !== userId).length,
    search: async (f) => log.filter((m) => matches(m, f)).slice(-f.limit),
    all: async () =>
      [...log].sort((a, b) => a.conversationId.localeCompare(b.conversationId) || a.seq - b.seq),
    reads: async (id) => ({ ...readMap.get(id) }),
    markRead: async (id, userId, seq) => {
      const reads = readMap.get(id) ?? {};
      readMap.set(id, { ...reads, [userId]: Math.max(reads[userId] ?? 0, seq) });
    },
  };
}

type Query = (sql: string, args?: unknown[]) => Promise<{ data: ChatMessage }[]>;

function querier(pool: Pool): Query {
  return async (sql, args = []) => {
    const client = await pool.connect();
    try {
      return (await client.queryObject<{ data: ChatMessage }>(sql, args)).rows;
    } finally {
      client.release();
    }
  };
}

const SEARCH_SQL = `SELECT data FROM rfq.chat_messages
  WHERE ($1::text IS NULL OR body ILIKE '%' || $1 || '%' OR sender_name ILIKE '%' || $1 || '%')
    AND ($2::text IS NULL OR sender_id = $2)
    AND ($3::text IS NULL OR conversation_id = $3)
    AND ($4::bigint IS NULL OR sent_at_ms >= $4)
    AND ($5::bigint IS NULL OR sent_at_ms <= $5)
  ORDER BY sent_at_ms DESC, seq DESC
  LIMIT $6`;

/** Messages in rfq.chat_messages, which only accepts inserts (migration 0045). */
const SEARCH_KEYS = ["q", "userId", "conversationId", "from", "to"] as const;

export function createPgChatStore(pool: Pool): ChatStore {
  const query = querier(pool);
  const once = serialised();
  const last = async (id: string) =>
    (
      await query(
        "SELECT data FROM rfq.chat_messages WHERE conversation_id = $1 ORDER BY seq DESC LIMIT 1",
        [id]
      )
    )[0]?.data;
  const insert = (m: ChatMessage) =>
    query(
      `INSERT INTO rfq.chat_messages
         (message_id, conversation_id, seq, sender_id, sender_name, kind, body, sent_at_ms, hash, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        m.messageId,
        m.conversationId,
        m.seq,
        m.senderId,
        m.senderName,
        m.kind,
        m.body,
        m.sentAt,
        m.hash,
        JSON.stringify(m),
      ]
    );
  return {
    conversations: createPgRfqStore<Conversation>(
      pool,
      "rfq.chat_conversations",
      "conversation_id"
    ),
    append: (m) =>
      once(m.conversationId, async () => {
        const next = chain(await last(m.conversationId), m);
        await insert(next);
        return next;
      }),
    messages: async (id, after, limit) =>
      (
        await query(
          `SELECT data FROM (SELECT data, seq FROM rfq.chat_messages
             WHERE conversation_id = $1 AND seq > $2 ORDER BY seq DESC LIMIT $3) recent
           ORDER BY seq`,
          [id, after, limit]
        )
      ).map((r) => r.data),
    last,
    unread: async (id, userId, after) => {
      const rows = await query(
        `SELECT jsonb_build_object('n', COUNT(*)) AS data FROM rfq.chat_messages
         WHERE conversation_id = $1 AND seq > $2 AND sender_id <> $3`,
        [id, after, userId]
      );
      return Number((rows[0]?.data as unknown as { n: number } | undefined)?.n ?? 0);
    },
    search: async (f) =>
      (await query(SEARCH_SQL, [...SEARCH_KEYS.map((k) => f[k] ?? null), f.limit]))
        .map((r) => r.data)
        .reverse(),
    all: async () =>
      (await query("SELECT data FROM rfq.chat_messages ORDER BY conversation_id, seq")).map(
        (r) => r.data
      ),
    reads: async (id) => {
      const rows = await query(
        `SELECT jsonb_object_agg(user_id, last_seq) AS data FROM rfq.chat_reads
         WHERE conversation_id = $1`,
        [id]
      );
      return (rows[0]?.data as unknown as Record<string, number> | null) ?? {};
    },
    markRead: async (id, userId, seq) => {
      await query(
        `INSERT INTO rfq.chat_reads (conversation_id, user_id, last_seq, read_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (conversation_id, user_id) DO UPDATE
           SET last_seq = GREATEST(rfq.chat_reads.last_seq, EXCLUDED.last_seq), read_at = now()`,
        [id, userId, seq]
      );
    },
  };
}
