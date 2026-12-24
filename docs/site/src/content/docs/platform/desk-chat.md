---
title: Desk chat
description: How trader, sales and client chat is stored, turned into RFQs and kept as a compliance record.
---

Desk chat lets traders, sales and clients talk in 1:1 conversations, in groups, and on a thread attached to each client RFQ. The desk can post axes, and a message that reads as a price request becomes an RFQ in one click. Every message is kept as an append-only, hash-chained record that compliance can search, export and verify. This is phase 3 of the rates epic ([#1530](https://github.com/milesburton/veta-trading-platform/issues/1530)).

## Where it runs

| Part | Where |
|---|---|
| Rules (hash chain, membership, quote recognition, search, CSV) | `backend/src/rfq/chat.ts`, pure functions |
| Storage, one writer per conversation | `backend/src/rfq/chat-store.ts` |
| Routes, presence, RFQs from messages | `backend/src/rfq/chat-routes.ts`, in the rfq service |
| Directory (who you can talk to) | `GET /directory` on user-service (`backend/src/user-service/directory.ts`) |
| Tables | `rfq.chat_conversations`, `rfq.chat_messages`, `rfq.chat_reads` (migration 0045) |
| Gateway | `/api/gateway/chat/*` (`backend/src/gateway/routes/chat.ts`) |
| UI | Desk Chat panel (`frontend/src/components/DeskChatPanel.tsx`) and the RFQ chat in the Rates RFQ panel |

The gateway sets `actorId`, `actorName` and `actorRole` from the session on every call, so the client cannot post as someone else. When a conversation is opened, the gateway swaps the requested members for the caller's directory entries. Anyone the caller may not contact is refused.

## Who can talk to whom

| Caller | Directory shows | Rules |
|---|---|---|
| Desk roles | everyone else | — |
| External client | traders, sales and desk heads only | a conversation with a client must include someone from the desk; clients never see each other |

A direct conversation has exactly one other person and is keyed by both ids, so opening it twice returns the same one. A group holds up to 20 people. An RFQ thread (`RFQ-<rfqId>`) exists only for client RFQs whose panel includes the VETA desk. The client and whoever on the desk opens it are members.

## Messages

| Kind | Made by | Shown as |
|---|---|---|
| `text` | anyone | plain text, at most 2,000 characters |
| `quote` | any text that reads as a price request | the text plus a **Request price** card |
| `axe` | trader, sales, desk head, admin | a card with the product, the desk's side, size, level and note, plus **Ask for a price** |
| `system` | the service | a centred line, e.g. who sent an RFQ from the conversation |

A price request is recognised from the text. For example, `1y5y payer 100m vs 4.00?` gives a SOFR 1y×5y payer swaption, 4.00% strike, 100m:

- **Index**: SONIA, GBP or sterling gives SONIA; ESTR, €STR or EUR gives €STR; otherwise SOFR.
- **Window**: `1y5y`, `1y x 5y`, `1y into 5y` or `6m/2y`; a single tenor such as `5y` is a swap.
- **Shape**: payer, receiver (rec), straddle, cap, floor, or swap/OIS/IRS, pay or receive.
- **Strike**: the number after `vs`, `@`, `at`, `k` or `strike`.
- **Notional**: in k, m, mm, mio, b or bn; default 100m.
- **Vol**: `bp vol`, `bpv` or `n` is normal vol, `v` or `vol` is Black; default 20% Black.

**Request price** and **Ask for a price** send an RFQ for that product through the [Rates RFQ](/veta-trading-platform/platform/rates-rfq/) desk, then post a system message naming the RFQ and its panel. An axe flips to the other side: a desk that sells asks the client to buy. A client's RFQ goes to the VETA desk, Northbridge Markets and Calder & Wynn. An internal user's goes to Northbridge, Calder & Wynn and Meridian.

## Presence, unread and receipts

The panel polls every two seconds. Anyone who has made a chat call in the last 30 seconds counts as online. Each member's read position (`rfq.chat_reads`) moves forward only, and the panel advances it as messages arrive. Unread counts are messages after your position that you did not send. **Seen by** lists the members whose position has reached the latest message. Read positions are not part of the compliance record.

## The compliance record

Messages are kept for record keeping under MiFID II (Article 16(7), and Article 76 of Delegated Regulation 2017/565). The controls:

1. **Append-only.** Triggers on `rfq.chat_messages` raise on `UPDATE`, `DELETE` and `TRUNCATE`. Where the `app_service` role exists, it has only `SELECT` and `INSERT` on the table.
2. **Hash chain.** Each message has a sequence number, the hash of the previous message (64 zeros for the first) and its own SHA-256 hash. That hash covers every field, in a fixed order, plus the previous hash. Appends to one conversation are serialised, so the chain cannot fork. `UNIQUE (conversation_id, seq)` backs this up in the database.
3. **Verify.** `GET /chat/compliance/verify` re-hashes every conversation and reports any sequence gap, broken link or altered content.
4. **Search and export.** `GET /chat/compliance/messages` filters on text, sender, conversation and time range, returning up to 5,000 messages, newest first. `GET /chat/compliance/export` returns the same filter as CSV, up to 100,000 rows.

All three compliance routes are limited to compliance and admin. The CSV columns are:

| Column | |
|---|---|
| `sent_at_utc` | ISO 8601 |
| `conversation_id`, `conversation`, `participants` | id, title and every member (name and role) |
| `seq`, `message_id` | position in the chain and unique id |
| `sender_id`, `sender_name`, `sender_role` | who sent it |
| `kind`, `body` | message kind and text (an axe's text describes it) |
| `rfq_id` | the RFQ a message started, if any |
| `hash` | the message's chain hash, to check against a later export |

Retention: nothing in VETA removes messages. The rules require at least five years, and up to seven if the regulator asks. Archiving after that is an operations task, outside the trading platform.

## API

| Method | Path | |
|---|---|---|
| GET | `/chat/directory` | who the caller can talk to |
| GET | `/chat/conversations` | the caller's conversations, with last message, unread and online |
| POST | `/chat/conversations` | open `{kind: "direct" \| "group", members, title?}` |
| GET | `/chat/conversations/:id/messages` | messages, receipts and online, for members only |
| POST | `/chat/conversations/:id/messages` | `{body}` or `{kind: "axe", axe}` |
| POST | `/chat/conversations/:id/read` | `{seq}` |
| POST | `/chat/conversations/:id/messages/:seq/rfq` | send the message's price request as an RFQ |
| POST | `/chat/rfq/:rfqId` | open or join the thread on a client RFQ |
| GET | `/chat/compliance/messages`, `/export`, `/verify` | compliance and admin |

## Limits

- Messages arrive by polling (two seconds), not by push.
- Presence is a 30-second window; there is no away or busy status.
- No attachments, edits or deletes. A correction is a new message, as the record requires.
- Quote recognition covers the shapes listed above; anything else is plain text.
