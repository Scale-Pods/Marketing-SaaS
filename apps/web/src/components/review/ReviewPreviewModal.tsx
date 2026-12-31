"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Link as LinkIcon,
  Paperclip,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { approveBlocker, localDayKey, mediaPickProblem, reviewActions } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { useToast } from "@/components/ui/Toast";
import { PlanLine } from "@/components/journey/PlanLine";
import { planDay } from "@/lib/plan-day";
import { useJob } from "@/lib/use-job";
import { uploadPostFile } from "@/lib/client/upload";
import { canOfferPublishing } from "@/lib/publish-rules";
import {
  addAttachmentAction,
  addCommentAction,
  cancelReviewAction,
  decideReviewAction,
  removeAttachmentAction,
  replaceMediaAction,
  reviseWithAiAction,
  submitForReviewAction,
} from "@/app/(app)/review/actions";
import { MEDIA_ACCEPT } from "./ImportModal";
import {
  STATUS_META,
  itemState,
  reviewerChoices,
  viewerOf,
  type ReviewAccess,
  type ReviewAttachment,
  type ReviewCommentItem,
  type ReviewContentItem,
  type Reviewer,
} from "./types";

const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

interface ReviewPreviewModalProps {
  item: ReviewContentItem | null;
  brandName: string;
  signedUrls: Record<string, string>;
  comments?: ReviewCommentItem[];
  attachments?: ReviewAttachment[];
  me: string;
  access: ReviewAccess;
  reviewers: Reviewer[];
  /** Move to the neighbouring post in the list; missing at either end. */
  onPrev?: () => void;
  onNext?: () => void;
  /** Called after something changed on the server, so the list can reload. */
  onChanged: () => void;
  onClose: () => void;
}

type Mode = "send_back" | "send" | "revise" | "replace" | null;

export function ReviewPreviewModal({
  item,
  brandName,
  signedUrls,
  comments = [],
  attachments = [],
  me,
  access,
  reviewers,
  onPrev,
  onNext,
  onChanged,
  onClose,
}: ReviewPreviewModalProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [commentText, setCommentText] = useState("");
  const [linkName, setLinkName] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [slide, setSlide] = useState(0);
  // The earlier version shown beside the present one, for this post.
  const [compared, setCompared] = useState<{ item: string; number: number } | null>(null);
  const attachRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);

  // An AI revision runs in the background and may outlast the post on screen, so it remembers which post it is for.
  const [revision, setRevision] = useState<{ jobId: string; itemId: string } | null>(null);
  const { job: reviseJob } = useJob(revision?.jobId ?? null);
  const reviseSeen = useRef<string | null>(null);

  useEffect(() => {
    if (!reviseJob || reviseSeen.current === reviseJob.id) return;
    if (reviseJob.status === "done") {
      reviseSeen.current = reviseJob.id;
      setRevision(null);
      notify("The AI revision is ready. Check it and send it for review again.", "success");
      onChanged();
    } else if (reviseJob.status === "failed" || reviseJob.status === "canceled") {
      reviseSeen.current = reviseJob.id;
      setRevision(null);
      notify(reviseJob.error_message ?? "The AI revision did not work. Nothing was charged.", "error");
    }
  }, [reviseJob, notify, onChanged]);

  // Start fresh on another post. A refresh of the same post keeps what is being typed.
  const id = item?.id;
  useEffect(() => {
    setMode(null);
    setNote("");
    setReviewerId("");
    setCommentText("");
    setLinkName("");
    setLinkUrl("");
    setSlide(0);
  }, [id]);

  // Left and right arrows move between posts, unless someone is typing.
  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, video")) return;
      if (e.key === "ArrowLeft") onPrev?.();
      else if (e.key === "ArrowRight") onNext?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [id, onPrev, onNext]);

  if (!item) return null;

  const media = item.media;
  const earlierNumbers = [...new Set(item.earlier.map((m) => m.number))];
  const newest = (earlierNumbers.at(-1) ?? 0) + 1;
  const beside = compared?.item === item.id && earlierNumbers.includes(compared.number) ? compared.number : null;
  const index = Math.min(slide, Math.max(0, media.length - 1));
  const current = media[index] ?? null;
  const currentUrl = current ? signedUrls[current.path] ?? (current.thumb_path ? signedUrls[current.thumb_path] : undefined) : undefined;

  const state = itemState(item);
  const viewer = viewerOf(me, access);
  const can = reviewActions(state, viewer);
  const blocker = approveBlocker(state, viewer);
  const status = item.status;
  const meta = STATUS_META[status];
  const wroteIt = item.created_by === me || item.edited_by === me || item.submitted_by === me;
  const revising = revision?.itemId === item.id;
  const canReplace = can.replace && access.canUpload;
  const canAttach = access.level >= 2 && ["draft", "ready", "in_review", "rejected"].includes(status);
  const canPublish = access.canWrite && canOfferPublishing(status, item.approved_at, access.approvalRequired);
  // Computed by the database: exactly what Publishing will send, so the reviewer approves what goes out.
  const caption = item.post_caption ?? "";

  function run(action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, done: string, after?: () => void) {
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return notify(res.error.message, "error");
      notify(done, "success");
      setMode(null);
      setNote("");
      after?.();
      onChanged();
    });
  }

  const itemId = item.id;
  const brandId = item.brand_id;
  const trimmed = note.trim();

  const approve = () => run(() => decideReviewAction({ itemIds: [itemId], decision: "approve" }), "Approved");
  const sendBack = () => run(() => decideReviewAction({ itemIds: [itemId], decision: "send_back", note: trimmed || undefined }), "Sent back for changes");
  const send = () => run(() => submitForReviewAction({ itemId, reviewerId: reviewerId || undefined, note: trimmed || undefined }), "Sent for review");
  const withdraw = () => run(() => cancelReviewAction({ itemId }), "Taken out of review");

  function revise() {
    if (!trimmed) return notify("Say what should change first.", "error");
    startTransition(async () => {
      const res = await reviseWithAiAction({ itemId, note: trimmed });
      if (!res.ok) return notify(res.error.message, "error");
      reviseSeen.current = null;
      setRevision({ jobId: res.data.jobId, itemId });
      setMode(null);
      setNote("");
      notify("AI revision started. This takes about 15 seconds.", "success");
    });
  }

  async function replace(files: File[]) {
    if (!files.length) return;
    const problem = mediaPickProblem(files.map((f) => f.type));
    if (problem) return notify(problem, "error");
    setUploading(true);
    try {
      const assetIds: string[] = [];
      for (const file of files) assetIds.push(await uploadPostFile(file, brandId));
      const res = await replaceMediaAction({ itemId, assetIds });
      if (!res.ok) throw new Error(res.error.message);
      notify("Creative replaced", "success");
      setMode(null);
      setSlide(0);
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Upload failed.", "error");
    } finally {
      setUploading(false);
      if (replaceRef.current) replaceRef.current.value = "";
    }
  }

  // Upload straight to storage with a short-lived URL from our server, then ask the server to confirm and check the
  // file, then attach it. Images and PDFs only, 25 MB at most.
  async function attachFile(file: File) {
    const isPdf = file.type === "application/pdf";
    const isImage = ["image/png", "image/jpeg", "image/webp"].includes(file.type);
    if (!isPdf && !isImage) return notify("Attach a PDF, PNG, JPG or WebP file.", "error");
    if (file.size > ATTACHMENT_MAX_BYTES) return notify("That file is over 25 MB. Please choose a smaller one.", "error");
    setUploading(true);
    try {
      const pre = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: isPdf ? "pdf" : "reference-image", contentType: file.type, size: file.size, brandId }),
      });
      const preJson = (await pre.json()) as { data?: { key: string; url: string; headers: Record<string, string> }; error?: { message: string } };
      if (!pre.ok || !preJson.data) throw new Error(preJson.error?.message ?? "Could not start the upload.");
      const put = await fetch(preJson.data.url, { method: "PUT", headers: preJson.data.headers, body: file });
      if (!put.ok) throw new Error("The upload did not finish. Please try again.");
      const conf = await fetch("/api/uploads/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: preJson.data.key }),
      });
      const confJson = (await conf.json()) as { data?: { key: string }; error?: { message: string } };
      if (!conf.ok || !confJson.data) throw new Error(confJson.error?.message ?? "The file did not pass our checks.");
      const res = await addAttachmentAction({ itemId, name: file.name.slice(0, 200), path: confJson.data.key });
      if (!res.ok) throw new Error(res.error.message);
      notify("File attached", "success");
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Upload failed.", "error");
    } finally {
      setUploading(false);
      if (attachRef.current) attachRef.current.value = "";
    }
  }

  function addLink(e: React.FormEvent) {
    e.preventDefault();
    const url = linkUrl.trim();
    if (!/^https:\/\/\S+$/i.test(url)) return notify("A link must start with https://", "error");
    run(
      () => addAttachmentAction({ itemId, name: linkName.trim() || url.replace(/^https:\/\//i, "").slice(0, 80), link: url }),
      "Link attached",
      () => {
        setLinkName("");
        setLinkUrl("");
      },
    );
  }

  function addComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim()) return;
    run(() => addCommentAction({ itemId, body: commentText.trim() }), "Comment added", () => setCommentText(""));
  }

  const overlayButton = "absolute flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white disabled:opacity-30";
  const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

  return (
    <Modal open onClose={onClose} title={item.title ?? "Review post"} size="2xl" bare>
      <div className="flex max-h-[90vh] flex-col md:flex-row">
        {/* The creative */}
        <div className="relative flex min-h-[200px] min-w-0 shrink-0 items-center justify-center overflow-hidden bg-black md:min-h-[520px] md:flex-1 md:shrink">
          {beside !== null ? (
            <div className="grid w-full grid-cols-2 gap-1">
              {([[`V${beside}`, item.earlier.filter((m) => m.number === beside)], [`V${newest} (now)`, media]] as const).map(([label, files]) => {
                const file = files[Math.min(index, files.length - 1)];
                const url = file ? signedUrls[file.path] : undefined;
                return (
                  <figure key={label} className="flex min-w-0 flex-col items-center gap-1 p-1">
                    <figcaption className="text-[11px] font-semibold text-white/80">{label}</figcaption>
                    {!url ? <p className="p-4 text-center text-xs text-white/70">Not available</p>
                      : file!.kind === "video" ? <video src={url} controls preload="metadata" className="max-h-[80vh] w-full object-contain" />
                      : file!.kind === "pdf" ? <a href={url} target="_blank" rel="noopener noreferrer" className="p-6 text-xs font-semibold text-white underline">Open the PDF</a>
                      : <img src={url} alt={`${item.title ?? "Post"}, ${label}`} className="max-h-[80vh] w-full object-contain" />}
                  </figure>
                );
              })}
            </div>
          ) : current?.kind === "video" && currentUrl ? (
            <video key={currentUrl} src={currentUrl} controls preload="metadata" className="max-h-[40vh] w-full object-contain md:max-h-[90vh]" />
          ) : current?.kind === "pdf" && currentUrl ? (
            <a href={currentUrl} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-2 p-10 text-sm font-semibold text-white">
              <ExternalLink className="h-6 w-6" /> Open the PDF
            </a>
          ) : current && currentUrl ? (
            <img src={currentUrl} alt={`${item.title ?? "Post"} ${index + 1}`} className="max-h-[40vh] w-full object-contain md:max-h-[90vh]" />
          ) : current ? (
            <p className="p-10 text-center text-sm text-white/70">The preview of this file is not available.</p>
          ) : (
            <p className="max-h-[90vh] overflow-y-auto whitespace-pre-line p-8 text-center text-sm leading-relaxed text-white/90">{caption || item.body || "No caption text."}</p>
          )}
          {media.length > 1 && (
            <>
              <button type="button" onClick={() => setSlide(index - 1)} disabled={index === 0} aria-label="Previous slide" className={`${overlayButton} left-3 top-1/2 -translate-y-1/2`}>
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setSlide(index + 1)} disabled={index === media.length - 1} aria-label="Next slide" className={`${overlayButton} right-3 top-1/2 -translate-y-1/2`}>
                <ChevronRight className="h-4 w-4" />
              </button>
              <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
                {index + 1} / {media.length}
              </span>
            </>
          )}
        </div>

        {/* Who it is for, what it says, and what to do with it */}
        <div className="flex min-h-0 w-full flex-1 flex-col md:w-[380px] md:flex-none">
          <div className="flex items-center gap-2 border-b border-border/50 px-4 py-3">
            <span className="truncate text-sm font-semibold text-foreground">{brandName}</span>
            <PlatformBadge platform={item.platform} size="sm" />
            <Badge tone={meta.tone}>{meta.label}</Badge>
            <span className="ml-auto flex shrink-0 items-center">
              <button type="button" onClick={onPrev} disabled={!onPrev} aria-label="Previous post" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button type="button" onClick={onNext} disabled={!onNext} aria-label="Next post" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
                <ChevronRight className="h-4 w-4" />
              </button>
              <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </span>
          </div>

          <div className="min-h-[96px] flex-1 space-y-4 overflow-y-auto px-4 py-3 md:min-h-0">
            <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{caption || "No caption yet."}</p>
            <p className="text-[11px] text-muted-foreground" suppressHydrationWarning>
              {item.type === "carousel" ? `Carousel, ${media.length} slides` : item.type.charAt(0).toUpperCase() + item.type.slice(1)} ·{" "}
              {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
            </p>
            <PlanLine place={item.plan} />

            {status === "rejected" && item.sentBackNote && (
              <div role="note" className="panel !p-3 text-xs">
                <p className="font-semibold text-foreground">What to change</p>
                <p className="mt-1 whitespace-pre-line text-muted-foreground">{item.sentBackNote}</p>
              </div>
            )}
            {status === "in_review" && (
              <p className="text-xs text-muted-foreground">
                {item.approvalStep
                  ? `Step ${item.approvalStep.step} of ${item.approvalStep.steps}: ${item.approvalStep.name} · waiting for ${item.approvalStep.waitingFor.join(", ") || "an owner or admin"}`
                  : `With ${item.reviewerName ?? "anyone who can approve"}`}
                {item.sentByName ? ` · sent by ${item.sentByName}` : ""}
              </p>
            )}
            {status === "ready" && access.stepNames.length > 0 && (
              <p className="text-xs text-muted-foreground">Approval goes in order: {access.stepNames.join(" → ")}.</p>
            )}

            {earlierNumbers.length > 0 && (
              <div className="space-y-2">
                <h3 className={heading}>Versions ({newest})</h3>
                <p className="text-xs text-muted-foreground">This is V{newest}. Pick an earlier one to see it beside this.</p>
                <div className="flex flex-wrap gap-1.5">
                  {earlierNumbers.map((n) => (
                    <button key={n} type="button" aria-pressed={beside === n} onClick={() => setCompared(beside === n ? null : { item: item.id, number: n })} className={`rounded-full border px-3 py-1 text-xs font-semibold ${beside === n ? "border-[var(--accent-green)] text-foreground" : "border-border text-muted-foreground"}`}>
                      V{n}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className={heading}>Attachments ({attachments.length})</h3>
              {attachments.length === 0 && (
                <p className="text-xs text-muted-foreground">{canAttach ? "Add a brief, a reference picture or a link for the reviewer." : "Nothing attached."}</p>
              )}
              {attachments.map((a) => (
                <div key={a.id} className="flex items-center gap-2 text-xs">
                  {a.kind === "link" ? <LinkIcon className="h-3.5 w-3.5 shrink-0 text-primary" /> : <Paperclip className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  {a.url ? (
                    <a href={a.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-semibold text-foreground hover:text-primary">{a.name}</a>
                  ) : (
                    <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{a.name}</span>
                  )}
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {a.kind === "file" && a.sizeBytes ? `${formatBytes(a.sizeBytes)} · ` : ""}
                    {a.addedBy}
                  </span>
                  {(access.level >= 3 || (access.level >= 2 && a.uploadedBy === me)) && (
                    <button
                      type="button"
                      onClick={() => run(() => removeAttachmentAction({ attachmentId: a.id }), "Attachment removed")}
                      disabled={isPending}
                      aria-label={`Remove ${a.name}`}
                      className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:text-destructive disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {canAttach && (
                <form onSubmit={addLink} className="flex flex-wrap gap-2">
                  <input type="text" aria-label="Link name" value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder="Name (optional)" maxLength={200} className="input !w-28 !text-xs" />
                  <input type="url" aria-label="Link address" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="Paste a link: https://" maxLength={500} className="input min-w-0 flex-1 !text-xs" />
                  <Button type="submit" variant="ghost" disabled={isPending || uploading || !linkUrl.trim()} className="min-h-[36px] !text-xs">
                    Add link
                  </Button>
                  {access.canUpload && (
                    <Button type="button" variant="ghost" disabled={isPending || uploading} onClick={() => attachRef.current?.click()} className="min-h-[36px] !text-xs">
                      <Paperclip className="mr-1.5 h-3.5 w-3.5" />
                      Attach file
                    </Button>
                  )}
                  <input ref={attachRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && void attachFile(e.target.files[0])} />
                </form>
              )}
            </div>

            <div className="space-y-2">
              <h3 className={heading}>Comments &amp; history ({comments.length})</h3>
              {comments.map((c) => (
                <div key={c.id} className="panel !p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{c.author}</span>
                    <span className="text-[11px] text-muted-foreground" suppressHydrationWarning>
                      {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{c.body}</p>
                </div>
              ))}
              <form onSubmit={addComment} className="flex gap-2">
                <input type="text" aria-label="Add a comment" value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Write a comment…" maxLength={2000} className="input flex-1 !text-xs" />
                <Button type="submit" variant="ghost" disabled={isPending || !commentText.trim()} aria-label="Send comment" className="min-h-[36px]">
                  <Send className="h-4 w-4" />
                </Button>
              </form>
            </div>
          </div>

          {/* Decisions */}
          <div className="space-y-2.5 border-t border-border/50 px-4 py-3">
            {blocker === "own" && (
              <p role="note" className="text-xs text-muted-foreground">You wrote or last changed this post, so someone else has to approve it.</p>
            )}
            {blocker === "step" && item.approvalStep && (
              <p role="note" className="text-xs text-muted-foreground">
                {item.approvalStep.canSendBack
                  ? "You approved an earlier step, so someone else has to approve this one."
                  : `This step (${item.approvalStep.name}) is for ${item.approvalStep.waitingFor.join(", ") || "an owner or admin"}.`}
              </p>
            )}
            {can.approve && access.selfApprove && wroteIt && (
              <p role="note" className="text-xs text-muted-foreground">Nobody else here can approve, so you may approve your own post. The history will say so.</p>
            )}
            {revising && (
              <p role="status" className="text-xs text-muted-foreground">The AI is revising this post…</p>
            )}

            {mode === "send_back" && (
              <div className="space-y-2">
                <textarea autoFocus aria-label="What should change" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should change? (optional)" className="input w-full !text-sm" />
                <ModeButtons confirm="Confirm send back" loading={isPending} onConfirm={sendBack} onCancel={() => setMode(null)} />
              </div>
            )}
            {mode === "send" && (
              <div className="space-y-2">
                {access.stepNames.length > 0 ? (
                  <p className="text-xs text-muted-foreground">It goes to step 1: {access.stepNames[0]}.</p>
                ) : (
                  <select aria-label="Who should review it" value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} className="input w-full !text-sm">
                    <option value="">Anyone who can approve</option>
                    {reviewerChoices(reviewers, item, me, access).map((r) => (
                      <option key={r.userId} value={r.userId}>{r.name} ({r.role})</option>
                    ))}
                  </select>
                )}
                <textarea aria-label="Note for the reviewer" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for the reviewer (optional)" className="input w-full !text-sm" />
                <ModeButtons confirm="Send" loading={isPending} onConfirm={send} onCancel={() => setMode(null)} />
              </div>
            )}
            {mode === "revise" && (
              <div className="space-y-2">
                <textarea autoFocus aria-label="What the AI should change" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should the AI change in the text?" className="input w-full !text-sm" />
                <ModeButtons confirm="Revise (about 1 credit)" loading={isPending} onConfirm={revise} onCancel={() => setMode(null)} />
              </div>
            )}
            {mode === "replace" && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Choose up to 10 pictures, or one video or PDF. They take the place of what is here now.
                  {["in_review", "approved", "scheduled"].includes(status) && " The post will need a new review."}
                </p>
                <div className="flex gap-2">
                  <Button type="button" loading={uploading} onClick={() => replaceRef.current?.click()} className="min-h-[40px] flex-1">
                    <Upload className="mr-1.5 h-4 w-4" />
                    Choose files
                  </Button>
                  <Button type="button" variant="ghost" disabled={uploading} onClick={() => setMode(null)} className="min-h-[40px]">Cancel</Button>
                </div>
                <input ref={replaceRef} type="file" multiple accept={MEDIA_ACCEPT} className="hidden" onChange={(e) => void replace(Array.from(e.target.files ?? []))} />
              </div>
            )}

            {mode === null && (
              <div className="flex flex-wrap gap-2">
                {can.approve && (
                  <Button type="button" loading={isPending} onClick={approve} className="min-h-[40px] flex-1">
                    <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    Approve
                  </Button>
                )}
                {can.sendBack && (
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setMode("send_back")} className="min-h-[40px]">
                    <RotateCcw className="mr-1.5 h-4 w-4" />
                    Send back
                  </Button>
                )}
                {canPublish && (
                  <Link href={`/publishing/new?item=${item.id}`} className="btn-primary inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 text-sm">
                    <Send className="h-4 w-4" />
                    {item.plan?.day && item.plan.day >= localDayKey(new Date()) ? `Schedule for ${planDay(item.plan.day)}` : "Schedule or post"}
                  </Link>
                )}
                {can.send && (
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setMode("send")} className="min-h-[40px]">
                    <Send className="mr-1.5 h-4 w-4" />
                    Send for review
                  </Button>
                )}
                {canReplace && (
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setMode("replace")} className="min-h-[40px]">
                    <Upload className="mr-1.5 h-4 w-4" />
                    Replace
                  </Button>
                )}
                {can.revise && (
                  <Button type="button" variant="ghost" disabled={isPending || revising} onClick={() => setMode("revise")} className="min-h-[40px]">
                    <Sparkles className="mr-1.5 h-4 w-4" />
                    Revise with AI
                  </Button>
                )}
                {can.withdraw && (
                  <Button type="button" variant="ghost" disabled={isPending} onClick={withdraw} className="min-h-[40px]">Withdraw</Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ModeButtons({ confirm, loading, onConfirm, onCancel }: { confirm: string; loading: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="flex gap-2">
      <Button type="button" loading={loading} onClick={onConfirm} className="min-h-[40px] flex-1">{confirm}</Button>
      <Button type="button" variant="ghost" disabled={loading} onClick={onCancel} className="min-h-[40px]">Cancel</Button>
    </div>
  );
}
