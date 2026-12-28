import { useSignal } from "@preact/signals-react";
import {
  parseQuickTrade,
  type QuickTradeIntent,
  QuickTradeIntentSchema,
} from "@veta/frontend/domain/quickTrade/parse.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import {
  useGetFeaturesQuery,
  useParseTicketMutation,
} from "@veta/frontend/store/parseTicketApi.ts";
import { selectOrderTicketWindowSize } from "@veta/frontend/store/uiSlice.ts";
import { openOrderTicketWindow } from "@veta/frontend/utils/orderTicketWindow.ts";
import type React from "react";
import { useMemo } from "react";
import { Announce } from "./LiveAnnouncer.tsx";

function formatIntent(intent: QuickTradeIntent): string {
  const parts: string[] = [intent.side, intent.symbol];
  if (intent.quantity !== undefined) parts.unshift(String(intent.quantity));
  if (intent.limitPrice !== undefined) parts.push(`@ ${intent.limitPrice}`);
  if (intent.strategy && intent.strategy !== "LIMIT") parts.push(intent.strategy);
  if (intent.twapDurationMinutes !== undefined) parts.push(`${intent.twapDurationMinutes}m`);
  if (intent.povRatePercent !== undefined) parts.push(`${intent.povRatePercent}%`);
  if (intent.tif && intent.tif !== "DAY") parts.push(intent.tif);
  return parts.join(" ");
}

export function QuickTradeBar() {
  const user = useAppSelector((s) => s.auth.user);
  const assets = useAppSelector((s) => s.market.assets);
  const ticketSize = useAppSelector(selectOrderTicketWindowSize);
  const [parseTicket, parseTicketState] = useParseTicketMutation();
  const { data: features } = useGetFeaturesQuery(undefined, { skip: user?.role !== "trader" });
  const aiEnabled = features?.quickTradeAi === true;

  const input = useSignal("");
  const flash = useSignal<{ kind: "ok" | "err"; msg: string } | null>(null);
  const aiOrder = useSignal<{ intent: QuickTradeIntent; text: string } | null>(null);

  const knownSymbols = useMemo(() => new Set(assets.map((a) => a.symbol)), [assets]);
  const symbolList = useMemo(() => assets.map((a) => a.symbol), [assets]);

  if (user?.role !== "trader") return null;

  const regexIntent = parseQuickTrade(input.value, { knownSymbols });
  const canAskAi =
    aiEnabled && !regexIntent && input.value.trim().length >= 8 && !parseTicketState.isLoading;

  function send() {
    if (!regexIntent) {
      flash.value = { kind: "err", msg: "Couldn't parse, try: buy 500 aapl @ 200 twap 30m" };
      return;
    }
    openOrderTicketWindow(ticketSize, regexIntent);
    flash.value = { kind: "ok", msg: `Opened ticket → ${formatIntent(regexIntent)}` };
    input.value = "";
  }

  async function askAi() {
    const text = input.value.trim();
    if (text.length === 0) return;
    flash.value = { kind: "ok", msg: "Asking AI…" };
    aiOrder.value = null;
    try {
      const result = await parseTicket({ input: text, symbols: symbolList }).unwrap();
      if ("intent" in result) {
        const parsed = QuickTradeIntentSchema.safeParse(result.intent);
        if (!parsed.success) {
          flash.value = { kind: "err", msg: "AI response failed validation" };
          return;
        }
        if (input.value.trim() !== text) {
          flash.value = null;
          return;
        }
        aiOrder.value = { intent: parsed.data, text };
        flash.value = null;
        return;
      }
      flash.value = { kind: "err", msg: `AI: ${result.error}` };
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 503) {
        flash.value = { kind: "err", msg: "AI is offline, try the shorthand grammar instead" };
      } else if (status === 504) {
        flash.value = { kind: "err", msg: "AI took too long, try again or use shorthand" };
      } else if (status === 422) {
        flash.value = { kind: "err", msg: "AI couldn't parse that, rephrase or use shorthand" };
      } else {
        flash.value = { kind: "err", msg: "AI request failed" };
      }
    }
  }

  function openAiTicket() {
    if (!aiOrder.value) return;
    const { intent, text } = aiOrder.value;
    openOrderTicketWindow(ticketSize, intent, text);
    flash.value = { kind: "ok", msg: "Opened ticket, check it before sending" };
    aiOrder.value = null;
    input.value = "";
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (regexIntent) send();
      else if (aiOrder.value) openAiTicket();
      else if (canAskAi) askAi();
    } else if (e.key === "Escape") {
      input.value = "";
      flash.value = null;
      aiOrder.value = null;
    }
  }

  const previewClass = regexIntent
    ? "text-semantic-status-success"
    : input.value.length > 0
      ? "text-semantic-status-warning"
      : "text-muted";

  return (
    <div
      data-testid="quick-trade-bar"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1 min-h-9 bg-page border-b border-panel text-xs"
    >
      <button
        type="button"
        data-testid="new-order-btn"
        onClick={() => openOrderTicketWindow(ticketSize)}
        className="shrink-0 px-3 py-0.5 rounded bg-emerald-700 hover:brightness-90 text-white text-[11px] font-semibold uppercase tracking-wide transition-colors"
      >
        + New Order
      </button>
      <span className="text-[10px] font-semibold tracking-widest uppercase text-semantic-status-success shrink-0">
        Quick trade
      </span>
      <input
        data-testid="quick-trade-input"
        value={input.value}
        onChange={(e) => {
          input.value = e.target.value;
          if (flash.value) flash.value = null;
          if (aiOrder.value) aiOrder.value = null;
        }}
        onKeyDown={onKeyDown}
        placeholder={
          aiEnabled
            ? "buy 500 aapl @ 200 twap 30m, or describe in natural language"
            : "buy 500 aapl @ 200 twap 30m"
        }
        aria-label={
          aiEnabled
            ? "Quick trade, natural-language order entry"
            : "Quick trade, shorthand order entry"
        }
        className="flex-1 min-w-40 bg-surface border border-panel rounded px-3 py-1 text-sm font-mono text-primary placeholder:text-subtle focus:outline-none focus:border-emerald-600"
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
      />
      <span
        data-testid="quick-trade-preview"
        className={`shrink-0 text-[11px] font-mono ${previewClass}`}
      >
        {regexIntent
          ? `→ ${formatIntent(regexIntent)}`
          : input.value.length === 0
            ? ""
            : aiOrder.value
              ? ""
              : "no match"}
      </span>
      <button
        type="button"
        data-testid="quick-trade-send"
        onClick={send}
        disabled={!regexIntent}
        className="shrink-0 px-3 py-0.5 rounded bg-emerald-700 hover:brightness-90 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-semibold uppercase tracking-wide transition-colors"
      >
        Send → Ticket
      </button>
      {aiEnabled && (
        <button
          type="button"
          data-testid="quick-trade-ask-ai"
          onClick={askAi}
          disabled={!canAskAi}
          title="Use the LLM to parse free-form instructions"
          className="shrink-0 px-2 py-0.5 rounded border border-semantic-status-success/40 hover:bg-semantic-status-success/6 disabled:opacity-30 disabled:cursor-not-allowed text-semantic-status-success text-[11px] font-semibold uppercase tracking-wide transition-colors"
        >
          {parseTicketState.isLoading ? "Asking…" : "Ask AI"}
        </button>
      )}
      {aiOrder.value && (
        <span
          data-testid="quick-trade-ai-order"
          role="alert"
          className="shrink-0 flex items-center gap-2 text-[11px] text-semantic-status-warning"
        >
          <span>
            ⚠ AI may be wrong:{" "}
            <span className="font-mono font-semibold">{formatIntent(aiOrder.value.intent)}</span>
          </span>
          <button
            type="button"
            data-testid="quick-trade-ai-open"
            onClick={openAiTicket}
            className="px-2 py-0.5 rounded border border-semantic-status-warning/40 hover:bg-semantic-status-warning/6 font-semibold uppercase tracking-wide transition-colors"
          >
            Check in ticket
          </button>
        </span>
      )}
      {flash.value && (
        <span
          data-testid="quick-trade-flash"
          className={`shrink-0 text-[10px] ${
            flash.value.kind === "ok"
              ? "text-semantic-status-success"
              : "text-semantic-status-warning"
          }`}
        >
          {flash.value.msg}
          <Announce message={flash.value.msg} />
        </span>
      )}
    </div>
  );
}
