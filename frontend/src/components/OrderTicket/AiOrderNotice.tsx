interface Props {
  text: string;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
}

export function AiOrderNotice({ text, confirmed, onConfirm }: Props) {
  return (
    <div
      className="rounded border border-amber-700/60 bg-amber-950/40 px-2.5 py-2 text-[11px] text-amber-400 space-y-1.5"
      data-testid="ai-order-notice"
    >
      <p className="font-semibold" role="alert">
        ⚠ AI filled in this order and may have got it wrong
      </p>
      <p>
        You typed: <span className="font-mono break-words">{text}</span>
      </p>
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          data-testid="ai-order-confirm"
          checked={confirmed}
          onChange={(e) => onConfirm(e.target.checked)}
        />
        I have checked every field in this order
      </label>
    </div>
  );
}
