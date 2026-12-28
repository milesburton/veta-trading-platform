import { signal } from "@preact/signals-react";
import { type Alert, selectToastQueue } from "@veta/frontend/store/alertsSlice.ts";
import { useAppSelector } from "@veta/frontend/store/hooks.ts";
import { useEffect } from "react";

type Urgency = "polite" | "assertive";

const messages = { polite: signal(""), assertive: signal("") };

/** Gap between clearing and setting a region, so repeating the same text is still read out. */
const REPEAT_GAP_MS = 50;

/**
 * Read a message to screen reader users without moving focus (WCAG 4.1.3).
 * "assertive" interrupts; keep it for things that need action now.
 */
export function announce(message: string, urgency: Urgency = "polite"): void {
  const region = messages[urgency];
  region.value = "";
  setTimeout(() => {
    region.value = message;
  }, REPEAT_GAP_MS);
}

function newest(queue: Alert[]): Alert | undefined {
  return queue.reduce<Alert | undefined>(
    (best, a) => ((a.lastTs ?? a.ts) > (best ? (best.lastTs ?? best.ts) : -1) ? a : best),
    undefined
  );
}

const SEVERITY_WORD: Record<Alert["severity"], string> = {
  CRITICAL: "Critical alert",
  WARNING: "Warning",
  INFO: "Notice",
};

/** Newest alert time already read out, so dismissing it does not re-read an older one. */
let announcedUpTo = Date.now();

/** Reads out each new toast alert; critical ones interrupt. */
function AlertAnnouncements() {
  const latest = newest(useAppSelector(selectToastQueue));
  useEffect(() => {
    const at = latest ? (latest.lastTs ?? latest.ts) : 0;
    if (!latest || at <= announcedUpTo) return;
    announcedUpTo = at;
    announce(
      `${SEVERITY_WORD[latest.severity]}: ${latest.message}`,
      latest.severity === "CRITICAL" ? "assertive" : "polite"
    );
  }, [latest]);
  return null;
}

/**
 * The page's two live regions. They are mounted once, before anything is
 * announced, because screen readers ignore a region that arrives with its text.
 */
export function LiveAnnouncer() {
  return (
    <div className="sr-only">
      <div role="status" aria-atomic="true" data-testid="live-announcer-polite">
        {messages.polite.value}
      </div>
      <div role="alert" aria-atomic="true" data-testid="live-announcer-assertive">
        {messages.assertive.value}
      </div>
      <AlertAnnouncements />
    </div>
  );
}

/** Announces `message` when it mounts or changes. Place it beside a transient message. */
export function Announce({ message, urgency = "polite" }: { message: string; urgency?: Urgency }) {
  useEffect(() => {
    if (message) announce(message, urgency);
  }, [message, urgency]);
  return null;
}
