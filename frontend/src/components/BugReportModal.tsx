import { useSignal } from "@preact/signals-react";
import { ATTACHMENT_CONTENT_TYPES, isAllowedAttachmentType } from "@shared/attachmentTypes";
import {
  captureScreenshotBlob,
  MAX_ATTACHMENT_BYTES,
  uploadAttachment,
} from "@veta/frontend/lib/ticketAttachmentUpload";
import {
  type BugCategory,
  type TicketKind,
  usePresignTicketAttachmentMutation,
  useSubmitBugReportMutation,
} from "@veta/frontend/store/gatewayApi.ts";
import type { ChangeEvent, FormEvent } from "react";
import { useEffect, useRef } from "react";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface AttachmentState {
  id: string;
  name: string;
  status: "uploading" | "done" | "error";
  url?: string;
  error?: string;
}

const CATEGORIES: ReadonlyArray<{ value: BugCategory; label: string }> = [
  { value: "ui", label: "UI / display" },
  { value: "data", label: "Data / pricing" },
  { value: "auth", label: "Sign in / permissions" },
  { value: "performance", label: "Performance / hangs" },
  { value: "other", label: "Other" },
];

const TICKET_KINDS: ReadonlyArray<{ value: TicketKind; label: string; hint: string }> = [
  { value: "bug", label: "Bug", hint: "Something is broken or behaves incorrectly." },
  { value: "feature", label: "Feature", hint: "A capability or workflow you want added." },
  { value: "comment", label: "Comment", hint: "General product feedback or a question." },
];

export function BugReportModal({ open, onClose }: Props) {
  const kind = useSignal<TicketKind>("bug");
  const title = useSignal("");
  const description = useSignal("");
  const category = useSignal<BugCategory>("ui");
  const submitted = useSignal(false);
  const undelivered = useSignal(false);
  const discordDelivered = useSignal(false);
  const ticketUrl = useSignal<string | null>(null);
  const ticketIssueNumber = useSignal<number | null>(null);
  const ticketFailureReason = useSignal<string | null>(null);
  const localError = useSignal<string | null>(null);
  const attachments = useSignal<AttachmentState[]>([]);
  const capturing = useSignal(false);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [submitBugReport, { isLoading }] = useSubmitBugReportMutation();
  const [presignAttachment] = usePresignTicketAttachmentMutation();

  // oxlint-disable react/exhaustive-deps -- submitted, undelivered and localError are stable signal refs whose .value is reset on open; only `open` should retrigger this effect
  useEffect(() => {
    if (!open) return;
    submitted.value = false;
    undelivered.value = false;
    discordDelivered.value = false;
    ticketUrl.value = null;
    ticketIssueNumber.value = null;
    ticketFailureReason.value = null;
    localError.value = null;
    attachments.value = [];
    const focusTimer = setTimeout(() => titleRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    globalThis.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(focusTimer);
      globalThis.removeEventListener("keydown", onKey);
    };
  }, [open]);
  // oxlint-enable react/exhaustive-deps

  if (!open) return null;

  async function uploadFile(file: Blob, name: string) {
    const activeCount = attachments.value.filter((a) => a.status !== "error").length;
    if (activeCount >= 5) {
      localError.value = "You can attach up to 5 files.";
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    attachments.value = [...attachments.value, { id, name, status: "uploading" }];
    try {
      const presigned = await presignAttachment({
        fileName: name,
        contentType: file.type || "application/octet-stream",
        sizeBytes: file.size,
      }).unwrap();
      await uploadAttachment(file, presigned);
      attachments.value = attachments.value.map((a) =>
        a.id === id ? { ...a, status: "done", url: presigned.objectUrl } : a
      );
    } catch {
      attachments.value = attachments.value.map((a) =>
        a.id === id ? { ...a, status: "error", error: "Upload failed." } : a
      );
    }
  }

  function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (!files) return;
    for (const file of Array.from(files)) {
      if (!isAllowedAttachmentType(file.type)) {
        attachments.value = [
          ...attachments.value,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            name: file.name,
            status: "error",
            error: "Unsupported file type.",
          },
        ];
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        attachments.value = [
          ...attachments.value,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            name: file.name,
            status: "error",
            error: "File exceeds 10MB limit.",
          },
        ];
        continue;
      }
      uploadFile(file, file.name);
    }
    event.target.value = "";
  }

  async function handleCaptureScreenshot() {
    capturing.value = true;
    try {
      const blob = await captureScreenshotBlob();
      await uploadFile(blob, `screenshot-${Date.now()}.png`);
    } catch {
      localError.value = "Screenshot capture was cancelled or is not supported here.";
    } finally {
      capturing.value = false;
    }
  }

  function removeAttachment(id: string) {
    attachments.value = attachments.value.filter((a) => a.id !== id);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    localError.value = null;
    const t = title.value.trim();
    const d = description.value.trim();
    if (t.length < 3) {
      localError.value = "Title must be at least 3 characters.";
      return;
    }
    if (d.length < 10) {
      localError.value = "Please describe what happened (at least 10 characters).";
      return;
    }
    if (attachments.value.some((a) => a.status === "uploading")) {
      localError.value = "Please wait for attachments to finish uploading.";
      return;
    }
    const result = await submitBugReport({
      kind: kind.value,
      title: t,
      description: d,
      category: category.value,
      url: typeof window !== "undefined" ? globalThis.location.pathname : "",
      attachments: attachments.value
        .filter((a) => a.status === "done" && a.url)
        .map((a) => a.url as string),
    });
    if ("error" in result) {
      const e = result.error as { status?: number; data?: { error?: string } };
      if (e.status === 401) localError.value = "Please sign in before raising tickets.";
      else if (e.data?.error) localError.value = e.data.error;
      else localError.value = "Submission failed. Please try again.";
      return;
    }
    if ("data" in result) {
      submitted.value = true;
      title.value = "";
      description.value = "";
      attachments.value = [];
      discordDelivered.value = result.data.discordDelivered === true;
      ticketUrl.value = result.data.ticket?.url ?? null;
      ticketIssueNumber.value = result.data.ticket?.issueNumber ?? null;
      ticketFailureReason.value = result.data.ticket?.reason ?? null;
      // 202 from backend signals "received but no external sink was configured"
      if (result.data.ok === false) {
        undelivered.value = true;
      }
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Close ticket modal"
        className="fixed inset-0 z-40 bg-page/70 cursor-default"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bug-report-heading"
        data-testid="bug-report-modal"
        className="fixed left-1/2 top-1/2 z-50 w-[28rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-divider bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-panel px-4 py-3">
          <h2 id="bug-report-heading" className="text-sm font-semibold text-primary">
            Raise a ticket
          </h2>
          <button
            type="button"
            data-testid="bug-report-close"
            onClick={onClose}
            className="text-muted hover:text-default transition-colors text-lg leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        {submitted.value ? (
          <div className="p-6 space-y-3 text-center">
            <div className="text-emerald-400 text-3xl" aria-hidden="true">
              ✓
            </div>
            <p data-testid="bug-report-success" className="text-sm text-primary font-medium">
              Thanks, your report is in.
            </p>
            {discordDelivered.value && !ticketUrl.value && ticketFailureReason.value && (
              <p className="text-xs text-amber-300" data-testid="github-ticketing-warning">
                Support was notified, but GitHub issue creation failed ({ticketFailureReason.value}
                ). An administrator should check the GitHub ticketing health.
              </p>
            )}
            <p className="text-xs text-muted">
              {ticketUrl.value
                ? discordDelivered.value
                  ? `Created GitHub issue #${ticketIssueNumber.value ?? "?"} and notified Support.`
                  : `Created GitHub issue #${ticketIssueNumber.value ?? "?"}. Support notification is not configured or failed.`
                : undelivered.value
                  ? "Received by the gateway, but no external ticket sink is configured or delivery failed."
                  : "Notified Support. GitHub ticketing is not configured for this environment."}
            </p>
            {ticketUrl.value && (
              <a
                href={ticketUrl.value}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex rounded border border-emerald-700 bg-emerald-900/30 px-3 py-1.5 text-xs text-emerald-300 hover:bg-emerald-900/60"
              >
                Open ticket
              </a>
            )}
            <button
              type="button"
              data-testid="bug-report-done"
              onClick={onClose}
              className="rounded border border-emerald-700 bg-emerald-900/30 px-4 py-1.5 text-xs text-emerald-300 hover:bg-emerald-900/60"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-4 space-y-3">
            <fieldset className="space-y-1">
              <legend className="block text-[10px] font-medium uppercase tracking-wider text-muted">
                Ticket type
              </legend>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Ticket type">
                {TICKET_KINDS.map((option) => (
                  <label
                    key={option.value}
                    className={`rounded border px-2 py-1.5 text-xs cursor-pointer transition-colors ${
                      kind.value === option.value
                        ? "border-emerald-500 bg-emerald-900/30 text-emerald-200"
                        : "border-divider bg-page text-muted hover:text-default"
                    }`}
                  >
                    <input
                      type="radio"
                      name="ticket-kind"
                      aria-label={option.label}
                      value={option.value}
                      checked={kind.value === option.value}
                      onChange={() => {
                        kind.value = option.value;
                      }}
                      disabled={isLoading}
                      className="sr-only"
                    />
                    <span className="block font-medium">{option.label}</span>
                    <span className="block text-[10px] opacity-80">{option.hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="space-y-1 block">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-muted">
                Short title
              </span>
              <input
                ref={titleRef}
                data-testid="bug-report-title"
                type="text"
                value={title.value}
                onChange={(e) => {
                  title.value = e.target.value;
                }}
                placeholder="Order Blotter doesn't show fills"
                maxLength={120}
                disabled={isLoading}
                className="w-full rounded border border-divider bg-page px-3 py-1.5 text-xs text-primary outline-none transition-colors focus:border-emerald-500 disabled:opacity-50"
              />
            </label>
            <label className="space-y-1 block">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-muted">
                Category
              </span>
              <select
                data-testid="bug-report-category"
                value={category.value}
                onChange={(e) => {
                  category.value = e.target.value as BugCategory;
                }}
                disabled={isLoading}
                className="w-full rounded border border-divider bg-page px-3 py-1.5 text-xs text-primary outline-none transition-colors focus:border-emerald-500 disabled:opacity-50"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-muted">
                Details
              </span>
              <textarea
                data-testid="bug-report-description"
                value={description.value}
                onChange={(e) => {
                  description.value = e.target.value;
                }}
                placeholder="Steps to reproduce, what you expected, or the feedback you want the team to track…"
                rows={5}
                maxLength={2000}
                disabled={isLoading}
                className="w-full rounded border border-divider bg-page px-3 py-1.5 text-xs text-primary outline-none transition-colors focus:border-emerald-500 disabled:opacity-50 resize-y"
              />
            </label>
            <div className="space-y-1">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-muted">
                Attachments
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  data-testid="bug-report-attach-file"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoading}
                  className="rounded border border-divider bg-page px-2.5 py-1 text-[11px] text-muted hover:text-default hover:border-muted disabled:opacity-50"
                >
                  Attach file
                </button>
                <button
                  type="button"
                  data-testid="bug-report-capture-screenshot"
                  onClick={handleCaptureScreenshot}
                  disabled={isLoading || capturing.value}
                  className="rounded border border-divider bg-page px-2.5 py-1 text-[11px] text-muted hover:text-default hover:border-muted disabled:opacity-50"
                >
                  {capturing.value ? "Capturing…" : "Capture screenshot"}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ATTACHMENT_CONTENT_TYPES.join(",")}
                  multiple
                  onChange={handleFileSelect}
                  className="hidden"
                  data-testid="bug-report-file-input"
                />
              </div>
              {attachments.value.length > 0 && (
                <ul className="space-y-1" data-testid="bug-report-attachments">
                  {attachments.value.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded border border-divider bg-page px-2 py-1 text-[11px]"
                    >
                      <span className="truncate text-muted">{a.name}</span>
                      <span className="flex items-center gap-2 shrink-0">
                        {a.status === "uploading" && <span className="text-muted">Uploading…</span>}
                        {a.status === "done" && <span className="text-emerald-400">Done</span>}
                        {a.status === "error" && (
                          <span className="text-red-400">{a.error ?? "Failed"}</span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeAttachment(a.id)}
                          aria-label={`Remove ${a.name}`}
                          className="text-muted hover:text-default"
                        >
                          ×
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="text-[10px] text-muted">
              When configured, this creates a GitHub issue and can notify Support. Your username,
              current page, and user-agent are included. Don't include passwords or sensitive data.
            </p>
            {localError.value && (
              <div
                data-testid="bug-report-error"
                className="text-center text-red-400 text-[11px] bg-red-900/20 border border-red-800 rounded px-3 py-1.5"
              >
                {localError.value}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={isLoading}
                className="rounded border border-divider bg-page px-3 py-1.5 text-xs text-muted hover:text-default hover:border-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="bug-report-submit"
                disabled={isLoading}
                className="inline-flex items-center gap-2 rounded bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-900/60"
              >
                {isLoading && (
                  <span className="h-3 w-3 rounded-full border border-white/60 border-t-transparent animate-spin" />
                )}
                {isLoading ? "Sending…" : "Raise ticket"}
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
