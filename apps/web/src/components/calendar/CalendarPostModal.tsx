"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ExternalLink, Pencil, RotateCw, X, XCircle } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import { cancelPostAction, reschedulePostAction, retryPostAction, updatePostAction } from "@/app/publishing/actions";
import type { CalendarPost } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const full = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

interface CalendarPostModalProps {
  post: CalendarPost;
  canManage: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  /** Called after something changed on the server, so the calendar can reload. */
  onChanged: () => void;
  onClose: () => void;
}

export function CalendarPostModal({ post, canManage, onPrev, onNext, onChanged, onClose }: CalendarPostModalProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [slide, setSlide] = useState(0);
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [caption, setCaption] = useState("");
  const [when, setWhen] = useState("");
  const [initialWhen, setInitialWhen] = useState("");

  // Left and right arrows move between posts, unless someone is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (editing || el.closest("input, textarea, select, video")) return;
      if (e.key === "ArrowLeft") onPrev?.();
      else if (e.key === "ArrowRight") onNext?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [editing, onPrev, onNext]);

  const index = Math.min(slide, Math.max(0, post.files.length - 1));
  const current = post.files[index] ?? null;
  const waiting = post.status === "scheduled" || post.status === "failed";
  // Text made from content is changed there; the database copies it onto the post.
  const ownText = !post.contentItemId;

  function startEdit() {
    // A failed post's time has passed, so a fresh one is offered.
    const at = post.status === "scheduled" && post.scheduledFor ? new Date(post.scheduledFor) : new Date(Date.now() + 60 * 60 * 1000);
    setWhen(toLocalInput(at));
    setInitialWhen(toLocalInput(at));
    setCaption(post.caption);
    setEditing(true);
  }

  function run(action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, done: string, after?: () => void) {
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return notify(res.error.message, "error");
      notify(done, "success");
      after?.();
      onChanged();
    });
  }

  function save() {
    if (!when) return notify("Choose a date and time.", "error");
    const moved = when !== initialWhen || post.status === "failed";
    const changedText = ownText && caption !== post.caption;
    if (!moved && !changedText) return setEditing(false);
    const scheduledFor = moved ? new Date(when).toISOString() : post.scheduledFor!;
    run(
      // Sending the schedule along with new text makes the server check it against the platform's rules.
      () => (changedText ? updatePostAction({ id: post.id, caption, mode: "schedule", scheduledFor }) : reschedulePostAction({ id: post.id, scheduledFor })),
      "Post updated",
      () => setEditing(false),
    );
  }

  const overlayButton = "absolute flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white disabled:opacity-30";
  const timeLine =
    post.status === "published" && post.publishedAt
      ? `Published ${full(post.publishedAt)}`
      : post.status === "failed"
        ? `Was due ${full(post.scheduledFor ?? post.createdAt)}`
        : post.scheduledFor
          ? `${post.status === "publishing" ? "Sending since" : "Goes out"} ${full(post.scheduledFor)}`
          : "";

  return (
    <>
      <Modal open onClose={onClose} title={post.caption.slice(0, 80) || "Post"} size="2xl" bare>
        <div className="flex max-h-[90vh] flex-col md:flex-row">
          <div className="relative flex min-h-[200px] min-w-0 shrink-0 items-center justify-center overflow-hidden bg-black md:min-h-[520px] md:flex-1 md:shrink">
            {current?.kind === "video" && current.url ? (
              <video key={current.url} src={current.url} controls preload="metadata" className="max-h-[40vh] w-full object-contain md:max-h-[90vh]" />
            ) : current?.kind === "pdf" && current.url ? (
              <a href={current.url} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-2 p-10 text-sm font-semibold text-white">
                <ExternalLink className="h-6 w-6" /> Open the PDF
              </a>
            ) : current?.url ? (
              <img src={current.url} alt={`Attachment ${index + 1}`} className="max-h-[40vh] w-full object-contain md:max-h-[90vh]" />
            ) : current ? (
              <p className="p-10 text-center text-sm text-white/70">The preview of this file is not available.</p>
            ) : (
              <p className="max-h-[90vh] overflow-y-auto whitespace-pre-line p-8 text-center text-sm leading-relaxed text-white/90">{post.caption || "No caption text."}</p>
            )}
            {post.files.length > 1 && (
              <>
                <button type="button" onClick={() => setSlide(index - 1)} disabled={index === 0} aria-label="Previous slide" className={`${overlayButton} left-3 top-1/2 -translate-y-1/2`}>
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => setSlide(index + 1)} disabled={index === post.files.length - 1} aria-label="Next slide" className={`${overlayButton} right-3 top-1/2 -translate-y-1/2`}>
                  <ChevronRight className="h-4 w-4" />
                </button>
                <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">
                  {index + 1} / {post.files.length}
                </span>
              </>
            )}
          </div>

          <div className="flex min-h-0 w-full flex-1 flex-col md:w-[380px] md:flex-none">
            <div className="flex items-center gap-2 border-b border-border/50 px-4 py-3">
              <PlatformBadge platform={post.platform} iconOnly className="shrink-0" />
              <span className="truncate text-sm font-semibold text-foreground">{post.accountName ?? "Channel"}</span>
              {post.story && <Badge tone="blue">Story</Badge>}
              <StatusBadge status={post.status} />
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

            <div className="min-h-[96px] flex-1 space-y-3 overflow-y-auto px-4 py-3 md:min-h-0">
              {editing ? (
                <>
                  <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                    Date and time (your local time)
                    <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="input w-full font-mono !text-xs" />
                  </label>
                  {ownText ? (
                    <textarea aria-label="Caption" rows={8} maxLength={5000} value={caption} onChange={(e) => setCaption(e.target.value)} className="input w-full !text-sm" />
                  ) : (
                    <p className="text-xs text-muted-foreground">The text and pictures come from the content. Change them in Creative Review.</p>
                  )}
                </>
              ) : (
                <>
                  <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{post.caption || "No caption."}</p>
                  <p className="text-[11px] text-muted-foreground">{timeLine}</p>
                  {post.status === "failed" && (
                    <p role="note" className="panel !p-3 text-xs text-destructive">{post.error ?? "It could not be published."}</p>
                  )}
                  {post.status === "scheduled" && post.error && (
                    <p role="note" className="panel !p-3 text-xs text-muted-foreground">The last try did not work: {post.error}</p>
                  )}
                </>
              )}
              {post.contentItemId && (
                <Link href={`/review?item=${post.contentItemId}`} className="inline-block text-xs font-semibold text-primary hover:underline">
                  Open the content
                </Link>
              )}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-border/50 px-4 py-3 empty:hidden">
              {editing ? (
                <>
                  <Button type="button" loading={isPending} onClick={save} className="min-h-[40px] flex-1">
                    {post.status === "failed" ? "Schedule again" : "Save"}
                  </Button>
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setEditing(false)} className="min-h-[40px]">Discard</Button>
                </>
              ) : (
                <>
                  {post.status === "failed" && canManage && (
                    <Button type="button" loading={isPending} onClick={() => run(() => retryPostAction({ id: post.id }), "Trying again now.")} className="min-h-[40px] flex-1">
                      <RotateCw className="mr-1.5 h-4 w-4" />
                      Retry now
                    </Button>
                  )}
                  {waiting && canManage && (
                    <Button type="button" variant="ghost" disabled={isPending} onClick={startEdit} className="min-h-[40px] flex-1">
                      <Pencil className="mr-1.5 h-4 w-4" />
                      {ownText ? "Edit" : "Change time"}
                    </Button>
                  )}
                  {post.status === "scheduled" && canManage && (
                    <Button type="button" variant="ghost" disabled={isPending} onClick={() => setConfirmCancel(true)} className="min-h-[40px] flex-1 whitespace-nowrap !text-destructive">
                      <XCircle className="mr-1.5 h-4 w-4" />
                      Cancel schedule
                    </Button>
                  )}
                  {post.status === "published" && post.postUrl && (
                    <a href={post.postUrl} target="_blank" rel="noopener noreferrer" className="btn-primary inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 text-sm">
                      View live
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this scheduled post?"
        message="It will not go out. You can schedule it again from Publishing."
        confirmLabel="Cancel the schedule"
        destructive
        busy={isPending}
        onConfirm={() => run(() => cancelPostAction({ id: post.id }), "The post has been taken off the schedule.", onClose)}
        onCancel={() => setConfirmCancel(false)}
      />
    </>
  );
}
