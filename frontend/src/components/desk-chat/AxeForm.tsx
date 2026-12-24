import { useSignal } from "@preact/signals-react";
import { CHAT_BUTTON } from "@veta/frontend/components/desk-chat/chatFormat.ts";
import {
  buildProduct,
  Choice,
  ProductTerms,
  useProductForm,
} from "@veta/frontend/components/rates-book/ProductTerms.tsx";
import { errorText, INPUT } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { useSendChatMessageMutation } from "@veta/frontend/store/chatApi.ts";
import type { TradeSide } from "@veta/frontend/types/ratesBook.ts";

const SIDES: { id: TradeSide; label: string }[] = [
  { id: "buy", label: "We buy" },
  { id: "sell", label: "We sell" },
];
const EXTRAS = [
  ["size", "Size, e.g. 250m"],
  ["level", "Level, e.g. 4.05"],
  ["note", "Note"],
] as const;

/** Post an axe: what the desk wants to do, which clients can ask a price on. */
export function AxeForm({
  conversationId,
  onDone,
}: {
  conversationId: string;
  onDone: () => void;
}) {
  const f = useProductForm();
  const side = useSignal<TradeSide>("buy");
  const extras = useSignal<Record<string, string>>({});
  const [send, state] = useSendChatMessageMutation();
  const post = async () => {
    const res = await send({
      conversationId,
      kind: "axe",
      body: "",
      axe: { product: buildProduct(f), side: side.value, ...extras.value },
    });
    if ("data" in res) onDone();
  };
  return (
    <div
      className="flex flex-col gap-2 rounded border border-divider p-2"
      data-testid="chat-axe-form"
    >
      <ProductTerms f={f} onChange={() => {}}>
        <Choice options={SIDES} value={side} label="Axe side" testId="chat-axe-side" />
      </ProductTerms>
      {EXTRAS.map(([k, placeholder]) => (
        <input
          key={k}
          className={INPUT}
          placeholder={placeholder}
          aria-label={placeholder}
          data-testid={`chat-axe-${k}`}
          value={extras.value[k] ?? ""}
          onChange={(e) => {
            extras.value = { ...extras.value, [k]: e.target.value };
          }}
        />
      ))}
      <button
        type="button"
        className={CHAT_BUTTON}
        data-testid="chat-axe-post"
        disabled={state.isLoading}
        onClick={() => void post()}
      >
        Post axe
      </button>
      {state.error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(state.error)}
        </p>
      )}
    </div>
  );
}
