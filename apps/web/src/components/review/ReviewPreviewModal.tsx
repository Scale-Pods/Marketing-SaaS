"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Link as LinkIcon,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { ContentItem, ContentItemMedia } from "@growth-os/db";
import { Modal } from "@/components/ui/Modal";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { useJob } from "@/lib/use-job";
import { canOfferPublishing } from "@/lib/publish-rules";
import {
  addAttachmentAction,
  addCommentAction,
  cancelReviewAction,
  decideReviewAction,
  removeAttachmentAction,
  reviseWithAiAction,
  submitForReviewAction,
} from "@/app/review/actions";

const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export interface ReviewCommentItem {
  id: string;
  author: string;
  kind: "comment" | "submitted" | "approved" | "sent_back" | "cancelled" | "revised" | "attached" | "reopened";
  body: string;
  createdAt: string;
}

/** A reference attached to a post: a file in our storage (opened with a short-lived link) or an https link. */
export interface ReviewAttachment {
  id: string;
  name: string;
  kind: "file" | "link";
  url: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedBy: string | null;
  addedBy: string;
  createdAt: string;
}

/** What the signed-in person may do here (from the database): 1 read and comment, 2 send for review, 3 approve. */
export interface ReviewAccess {
  level: number;
  /** "Someone else has to approve my work" (the plan asks for two people and there is a second approver). */
  makerChecker: boolean;
  /** The plan requires approval before publishing. */
  approvalRequired: boolean;
  /** Two-person plan, but nobody else can approve, so this person may approve their own. */
  selfApprove: boolean;
}

export interface Reviewer {
  userId: string;
  name: string;
  role: string;
}

export interface ReviewContentItem extends ContentItem {
  media: ContentItemMedia[];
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
  /** Called after something changed on the server, so the list can reload. */
  onChanged: () => void;
  onClose: () => void;
}

const STATUS_META: Record<
  ContentItem["status"],
  { label: string; tone: BadgeTone }
> = {
  draft: { label: "Draft", tone: "grey" },
  ready: { label: "Ready", tone: "blue" },
  in_review: { label: "In review", tone: "orange" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Sent back", tone: "orange" },
  scheduled: { label: "Scheduled", tone: "blue" },
  published: { label: "Published", tone: "green" },
  archived: { label: "Archived", tone: "grey" },
};

export function ReviewPreviewModal({
  item,
  brandName,
  signedUrls,
  comments = [],
  attachments = [],
  me,
  access,
  reviewers,
  onChanged,
  onClose,
}: ReviewPreviewModalProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [linkName, setLinkName] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [mockup, setMockup] = useState<"instagram" | "linkedin">("instagram");
  const [slideIndex, setSlideIndex] = useState(0);
  const [reviewerNote, setReviewerNote] = useState("");
  const [commentText, setCommentText] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [reviseJobId, setReviseJobId] = useState<string | null>(null);
  const { job: reviseJob } = useJob(reviseJobId);
  const reviseSeen = useRef<string | null>(null);

  // The AI revision runs in the background: tell the person how it ended, once.
  useEffect(() => {
    if (!reviseJob || reviseSeen.current === reviseJob.id) return;
    if (reviseJob.status === "done") {
      reviseSeen.current = reviseJob.id;
      setReviseJobId(null);
      notify("The AI revision is ready. Check it and send it for review again.", "success");
      onChanged();
    } else if (reviseJob.status === "failed" || reviseJob.status === "canceled") {
      reviseSeen.current = reviseJob.id;
      setReviseJobId(null);
      notify(reviseJob.error_message ?? "The AI revision did not work. Nothing was charged.", "error");
    }
  }, [reviseJob, notify, onChanged]);

  useEffect(() => {
    if (!item) return;
    setSlideIndex(0);
    setReviewerNote("");
    setCommentText("");
    setReviewerId("");
    setLinkName("");
    setLinkUrl("");
    setMockup(item.platform === "linkedin" ? "linkedin" : "instagram");
  }, [item]);

  if (!item) return null;

  const media = item.media ?? [];
  const currentMedia = media[slideIndex] ?? null;
  const currentUrl = currentMedia
    ? signedUrls[currentMedia.path] ??
      (currentMedia.thumb_path ? signedUrls[currentMedia.thumb_path] : undefined)
    : undefined;

  // Computed by the database: exactly what Publishing will send, so the reviewer approves what goes out.
  const fullCaption = item.post_caption ?? "";

  const statusMeta = STATUS_META[item.status];
  const status = item.status;
  const canEditStage = ["draft", "ready", "rejected"].includes(status);
  const inReview = status === "in_review";
  const isMaker = item.submitted_by === me;
  const wroteIt = item.created_by === me || item.edited_by === me;
  const makerBlocked = inReview && access.makerChecker && (isMaker || wroteIt);
  const canSubmit = access.level >= 2 && canEditStage;
  const canDecideThis = access.level >= 3 && inReview && !makerBlocked;
  const canWithdraw = inReview && (isMaker || access.level >= 3);
  const canRevise = access.level >= 2 && canEditStage;
  const revising = reviseJobId !== null;
  const canAttach = access.level >= 2 && ["draft", "ready", "in_review", "rejected"].includes(status);
  const canPublish = canOfferPublishing(status, item.approved_at, access.approvalRequired);

  function canRemoveAttachment(a: ReviewAttachment) {
    return access.level >= 3 || (access.level >= 2 && a.uploadedBy === me);
  }

  function handleAddLink(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;
    const url = linkUrl.trim();
    if (!/^https:\/\/\S+$/i.test(url)) {
      notify("A link must start with https://", "error");
      return;
    }
    startTransition(async () => {
      const res = await addAttachmentAction({ itemId: item.id, name: linkName.trim() || url.replace(/^https:\/\//i, "").slice(0, 80), link: url });
      if (!res.ok) notify(res.error.message, "error");
      else {
        setLinkName("");
        setLinkUrl("");
        notify("Link attached", "success");
        onChanged();
      }
    });
  }

  function handleRemoveAttachment(a: ReviewAttachment) {
    startTransition(async () => {
      const res = await removeAttachmentAction({ attachmentId: a.id });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Attachment removed", "success");
        onChanged();
      }
    });
  }

  // Upload straight to storage with a short-lived URL from our server, then ask the server to confirm and check the
  // file, then attach it. Images and PDFs only, 25 MB at most.
  async function handleFile(file: File) {
    if (!item) return;
    const isPdf = file.type === "application/pdf";
    const isImage = ["image/png", "image/jpeg", "image/webp"].includes(file.type);
    if (!isPdf && !isImage) return notify("Attach a PDF, PNG, JPG or WebP file.", "error");
    if (file.size > ATTACHMENT_MAX_BYTES) return notify("That file is over 25 MB. Please choose a smaller one.", "error");
    setUploading(true);
    try {
      const pre = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: isPdf ? "pdf" : "reference-image", contentType: file.type, size: file.size, brandId: item.brand_id ?? undefined }),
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
      const res = await addAttachmentAction({ itemId: item.id, name: file.name.slice(0, 200), path: confJson.data.key });
      if (!res.ok) throw new Error(res.error.message);
      notify("File attached", "success");
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Upload failed.", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function done(message: string) {
    notify(message, "success");
    setReviewerNote("");
    onChanged();
  }

  function handleSubmit() {
    if (!item) return;
    startTransition(async () => {
      const res = await submitForReviewAction({ itemId: item.id, reviewerId: reviewerId || undefined, note: reviewerNote.trim() || undefined });
      if (!res.ok) notify(res.error.message, "error");
      else done("Sent for review");
    });
  }

  function handleDecision(decision: "approve" | "send_back") {
    if (!item) return;
    startTransition(async () => {
      const res = await decideReviewAction({ itemIds: [item.id], decision, note: reviewerNote.trim() || undefined });
      if (!res.ok) notify(res.error.message, "error");
      else done(decision === "approve" ? "Approved" : "Sent back for edits");
    });
  }

  function handleWithdraw() {
    if (!item) return;
    startTransition(async () => {
      const res = await cancelReviewAction({ itemId: item.id });
      if (!res.ok) notify(res.error.message, "error");
      else done("Taken out of review");
    });
  }

  function handleReviseWithAi() {
    if (!item) return;
    if (!reviewerNote.trim()) {
      notify("Say what should change in the notes box first.", "error");
      return;
    }
    startTransition(async () => {
      const res = await reviseWithAiAction({ itemId: item.id, note: reviewerNote.trim() });
      if (!res.ok) notify(res.error.message, "error");
      else {
        reviseSeen.current = null;
        setReviseJobId(res.data.jobId);
        notify("AI revision started. This takes about 15 seconds.", "success");
      }
    });
  }

  function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!item || !commentText.trim()) return;
    startTransition(async () => {
      const res = await addCommentAction({ itemId: item.id, body: commentText.trim() });
      if (!res.ok) notify(res.error.message, "error");
      else {
        setCommentText("");
        notify("Comment added", "success");
        onChanged();
      }
    });
  }

  return (
    <Modal
      open={Boolean(item)}
      onClose={onClose}
      title={item.title ?? "Review content"}
      size="xl"
    >
      <div className="max-h-[78vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Platform Mockup */}
          <div className="space-y-3 lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">
                Platform preview
              </span>
              <div className="inline-flex rounded-xl border border-border bg-background p-1">
                <button
                  type="button"
                  aria-pressed={mockup === "instagram"}
                  onClick={() => setMockup("instagram")}
                  className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                    mockup === "instagram"
                      ? "bg-primary text-ctaText"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Instagram (4:5)
                </button>
                <button
                  type="button"
                  aria-pressed={mockup === "linkedin"}
                  onClick={() => setMockup("linkedin")}
                  className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                    mockup === "linkedin"
                      ? "bg-primary text-ctaText"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  LinkedIn
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
              <div className="flex items-center gap-2.5 border-b border-border/50 px-4 py-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                  {brandName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {brandName}
                  </p>
                  <p className="text-[11px] text-muted-foreground capitalize">
                    {mockup} preview
                  </p>
                </div>
              </div>

              {mockup === "linkedin" && fullCaption && (
                <div className="border-b border-border/40 px-4 py-3 text-xs leading-relaxed text-foreground whitespace-pre-line">
                  {fullCaption}
                </div>
              )}

              <div
                className={`relative flex items-center justify-center bg-fill-tertiary ${
                  mockup === "instagram" ? "aspect-[4/5]" : "aspect-square"
                }`}
              >
                {currentUrl ? (
                  <img
                    src={currentUrl}
                    alt={`${item.title ?? "Post"} slide ${slideIndex + 1}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <p className="px-6 text-center text-xs text-muted-foreground">
                    {item.type === "caption"
                      ? "Caption-only post (no media attached)"
                      : "Media preview unavailable"}
                  </p>
                )}

                {media.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setSlideIndex((i) => Math.max(0, i - 1))
                      }
                      disabled={slideIndex === 0}
                      aria-label="Previous slide"
                      className="absolute left-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-background/80 text-foreground shadow backdrop-blur-sm disabled:opacity-30"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSlideIndex((i) => Math.min(media.length - 1, i + 1))
                      }
                      disabled={slideIndex === media.length - 1}
                      aria-label="Next slide"
                      className="absolute right-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-background/80 text-foreground shadow backdrop-blur-sm disabled:opacity-30"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <span className="absolute bottom-2.5 right-2.5 rounded-full bg-background/85 px-2.5 py-1 text-[11px] font-semibold text-foreground backdrop-blur-sm">
                      {slideIndex + 1} / {media.length}
                    </span>
                  </>
                )}
              </div>

              {mockup === "instagram" && fullCaption && (
                <div className="px-4 py-3 text-xs leading-relaxed text-foreground whitespace-pre-line">
                  {fullCaption}
                </div>
              )}
            </div>
          </div>

          {/* Right: Caption, Notes, AI Revise, Decisions & Comments */}
          <div className="space-y-5 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                {item.platform && (
                  <Badge tone="blue" className="capitalize">
                    {item.platform}
                  </Badge>
                )}
                <Badge tone="grey" className="capitalize">
                  {item.type}
                </Badge>
              </div>
              <span className="text-xs text-muted-foreground">
                {formatDistanceToNow(new Date(item.created_at), {
                  addSuffix: true,
                })}
              </span>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="review-note"
                className="text-xs font-semibold text-foreground"
              >
                {inReview ? "Reviewer notes" : "Notes"}
              </label>
              <textarea
                id="review-note"
                rows={3}
                value={reviewerNote}
                onChange={(e) => setReviewerNote(e.target.value)}
                placeholder={
                  inReview
                    ? "Add feedback for edits (sent to the person who submitted it)…"
                    : "A note for the reviewer, or what the AI should change…"
                }
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>

            {canRevise && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-fill-tertiary/50 p-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Coins className="h-3.5 w-3.5" />
                  About 1 credit
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  loading={revising}
                  disabled={isPending}
                  onClick={handleReviseWithAi}
                  className="min-h-[40px]"
                >
                  <Sparkles className="mr-1.5 h-4 w-4" />
                  Revise with AI
                </Button>
              </div>
            )}

            {canPublish && (
              <Link
                href={`/publishing/new?item=${item.id}`}
                className="btn-primary inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl text-sm"
              >
                <Send className="h-4 w-4" />
                Schedule or post
              </Link>
            )}

            {canSubmit && (
              <div className="space-y-2">
                <div className="space-y-1.5">
                  <label htmlFor="review-reviewer" className="text-xs font-semibold text-foreground">
                    Who should review it?
                  </label>
                  <select
                    id="review-reviewer"
                    value={reviewerId}
                    onChange={(e) => setReviewerId(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <option value="">Anyone who can approve</option>
                    {reviewers
                      .filter((r) => !(access.makerChecker && (r.userId === me || r.userId === item.created_by || r.userId === item.edited_by)))
                      .map((r) => (
                        <option key={r.userId} value={r.userId}>
                          {r.name} ({r.role})
                        </option>
                      ))}
                  </select>
                </div>
                <Button type="button" onClick={handleSubmit} loading={isPending} className="min-h-[40px] w-full">
                  <Send className="mr-1.5 h-4 w-4" />
                  Send for review
                </Button>
              </div>
            )}

            {inReview && (
              <div className="space-y-2">
                {makerBlocked && (
                  <p role="note" className="rounded-xl border border-border/60 bg-fill-tertiary/50 p-3 text-xs text-muted-foreground">
                    {isMaker ? "You sent this for review" : "You wrote or last changed this post"}, so someone else has to approve it.
                  </p>
                )}
                {access.selfApprove && (isMaker || wroteIt) && (
                  <p role="note" className="rounded-xl border border-border/60 bg-fill-tertiary/50 p-3 text-xs text-muted-foreground">
                    Nobody else in this workspace can approve, so you may approve your own post. The history will say so.
                  </p>
                )}
                {!makerBlocked && access.level < 3 && (
                  <p role="note" className="rounded-xl border border-border/60 bg-fill-tertiary/50 p-3 text-xs text-muted-foreground">
                    Waiting for a reviewer. You can comment below.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => handleDecision("approve")}
                    loading={isPending}
                    disabled={!canDecideThis}
                    className="min-h-[40px] flex-1"
                  >
                    <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    Approve
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleDecision("send_back")}
                    disabled={isPending || access.level < 3}
                    className="min-h-[40px] flex-1"
                  >
                    <RotateCcw className="mr-1.5 h-4 w-4" />
                    Send back
                  </Button>
                  {canWithdraw && (
                    <Button type="button" variant="ghost" onClick={handleWithdraw} disabled={isPending} className="min-h-[40px]">
                      Withdraw
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-3 border-t border-border/60 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Attachments ({attachments.length})
              </h3>
              {attachments.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {canAttach ? "Add a brief, a reference image or a link so the reviewer has the context." : "Nothing attached."}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {attachments.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 rounded-xl border border-border/50 bg-background px-3 py-2 text-xs">
                      <span className="flex min-w-0 items-center gap-2">
                        {a.kind === "link" ? <LinkIcon className="h-3.5 w-3.5 shrink-0 text-primary" /> : <Paperclip className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        {a.url ? (
                          <a href={a.url} target="_blank" rel="noopener noreferrer" className="truncate font-semibold text-foreground hover:text-primary">
                            {a.name}
                          </a>
                        ) : (
                          <span className="truncate font-semibold text-foreground">{a.name}</span>
                        )}
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {a.kind === "file" && a.sizeBytes ? `${formatBytes(a.sizeBytes)} · ` : ""}
                          {a.addedBy}
                        </span>
                      </span>
                      {canRemoveAttachment(a) && (
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(a)}
                          disabled={isPending}
                          aria-label={`Remove ${a.name}`}
                          className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-fill-tertiary hover:text-destructive disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canAttach && (
                <div className="space-y-2">
                  <form onSubmit={handleAddLink} className="flex flex-wrap gap-2">
                    <label htmlFor="attach-link-name" className="sr-only">Link name</label>
                    <input
                      id="attach-link-name"
                      type="text"
                      value={linkName}
                      onChange={(e) => setLinkName(e.target.value)}
                      placeholder="Name (optional)"
                      maxLength={200}
                      className="min-h-[40px] w-32 rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    />
                    <label htmlFor="attach-link-url" className="sr-only">Link address</label>
                    <input
                      id="attach-link-url"
                      type="url"
                      value={linkUrl}
                      onChange={(e) => setLinkUrl(e.target.value)}
                      placeholder="https://"
                      maxLength={500}
                      className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    />
                    <Button type="submit" variant="ghost" disabled={isPending || uploading || !linkUrl.trim()} className="min-h-[40px]">
                      <LinkIcon className="mr-1.5 h-4 w-4" />
                      Add link
                    </Button>
                  </form>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="ghost" loading={uploading} disabled={isPending} onClick={() => fileRef.current?.click()} className="min-h-[40px]">
                      <Paperclip className="mr-1.5 h-4 w-4" />
                      Upload a file
                    </Button>
                    <span className="text-[11px] text-muted-foreground">PDF, PNG, JPG or WebP, up to 25 MB. Uploading needs Edit access to Studio; links work for everyone who can send for review.</span>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && void handleFile(e.target.files[0])}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-border/60 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Comments &amp; activity ({comments.length})
              </h3>

              {comments.length === 0 ? (
                <EmptyState
                  icon={<MessageSquare className="h-4 w-4" />}
                  title="No comments or activity yet"
                  hint="Comments, approvals, and send-back events will appear here."
                  className="p-5"
                />
              ) : (
                <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                  {comments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl border border-border/50 bg-background p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
                          {c.author}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {formatDistanceToNow(new Date(c.createdAt), {
                            addSuffix: true,
                          })}
                        </span>
                      </div>
                      <p className="mt-1 text-muted-foreground">{c.body}</p>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddComment} className="flex gap-2">
                <label htmlFor="review-comment-input" className="sr-only">
                  Add a comment
                </label>
                <input
                  id="review-comment-input"
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a comment…"
                  className="min-h-[40px] flex-1 rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
                <Button
                  type="submit"
                  variant="ghost"
                  disabled={isPending || !commentText.trim()}
                  aria-label="Send comment"
                  className="min-h-[40px]"
                >
                  <Send className="h-4 w-4" />
                </Button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
