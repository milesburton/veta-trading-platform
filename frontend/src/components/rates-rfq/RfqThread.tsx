import { ChatThread } from "@veta/frontend/components/desk-chat/ChatThread.tsx";
import { errorText } from "@veta/frontend/components/rates-book/ratesFormat.ts";
import { useOpenRfqThreadMutation } from "@veta/frontend/store/chatApi.ts";
import { useEffect } from "react";

/** The chat between the client and the desk on one client RFQ, opened on first view. */
export function RfqThread({ rfqId }: { rfqId: string }) {
  const [open, { data, error }] = useOpenRfqThreadMutation();
  useEffect(() => {
    void open(rfqId);
  }, [open, rfqId]);
  return (
    <div className="flex flex-col gap-1 border-t border-divider pt-2" data-testid="rfq-thread">
      <span className="text-label">RFQ chat · client and VETA desk</span>
      {error && (
        <p className="text-[10px] text-amber-400" role="alert">
          {errorText(error)}
        </p>
      )}
      {data && <ChatThread conversationId={data.conversationId} />}
    </div>
  );
}
