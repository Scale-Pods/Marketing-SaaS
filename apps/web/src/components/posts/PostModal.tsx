"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ExternalLink, Pencil, RotateCw, Send, XCircle } from "lucide-react";
import { postActions } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import { cancelPostAction, postNowAction, reschedulePostAction, retryPostAction, updatePostAction } from "@/app/(app)/publishing/actions";
import { MediaStage } from "./MediaStage";
import { PanelNav } from "./PanelNav";
import type { PostView } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const full = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function timeLine(post: PostView): string {
  if (post.status === "draft") return "Draft, not scheduled.";
  if (post.status === "canceled") return "Canceled. It will not go out.";
  if (post.status === "failed") return `Was due ${full(post.scheduledFor ?? post.createdAt)}`;
  if (post.status === "published") return post.publishedAt ? `Published ${full(post.publishedAt)}` : "Published";
  if (!post.scheduledFor) return "";
  return `${post.status === "publishing" ? "Sending since" : "Goes out"} ${full(post.scheduledFor)}`;
}

interface PostModalProps {
  post: PostView;
  /** Publishing edit access. */
  canManage: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  /** Called after something changed on the server, so the screen can reload. */
  onChanged: () => void;
  onClose: () => void;
}

/** One post: its picture, where it stands, and what can be done with it. Used by the calendar and by Publishing. */
export function PostModal({ post, canManage, onPrev, onNext, onChanged, onClose }: PostModalProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"cancel" | "postNow" | null>(null);
  const [caption, setCaption] = useState("");
  const [when, setWhen] = useState("");
  const [initialWhen, setInitialWhen] = useState("");

  const can = postActions(post.status, canManage);
  // Text made from content is changed there; the database copies it onto the post.
  const ownText = !post.contentItemId;
  const scheduled = post.status === "scheduled";

  function startEdit() {
    // Anything without a time still ahead is offered a fresh one.
    const at = scheduled && post.scheduledFor ? new Date(post.scheduledFor) : new Date(Date.now() + 60 * 60 * 1000);
    setWhen(toLocalInput(at));
    setInitialWhen(toLocalInput(at));
    setCaption(post.caption);
    setEditing(true);
  }

  function run(action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, done: string, after?: () => void) {
    startTransition(async () => {
      const res = await action();
      setConfirm(null);
      if (!res.ok) return notify(res.error.message, "error");
      notify(done, "success");
      after?.();
      onChanged();
    });
  }

  const changedText = ownText && editing && caption !== post.caption;

  function save() {
    if (!when) return notify("Choose a date and time.", "error");
    const moved = when !== initialWhen || !scheduled;
    if (!moved && !changedText) return setEditing(false);
    const scheduledFor = moved ? new Date(when).toISOString() : post.scheduledFor!;
    run(
      // Sending the schedule along with new text makes the server check it against the platform's rules.
      () => (changedText ? updatePostAction({ id: post.id, caption, mode: "schedule", scheduledFor }) : reschedulePostAction({ id: post.id, scheduledFor })),
      scheduled ? "Post updated" : "Scheduled",
      () => setEditing(false),
    );
  }

  const saveDraft = () => run(() => updatePostAction({ id: post.id, caption }), "Draft saved", () => setEditing(false));
  const action = "min-h-[40px] flex-1 whitespace-nowrap";

  return (
    <>
      <Modal open onClose={onClose} title={post.caption.slice(0, 80) || "Post"} size="2xl" bare>
        <div className="flex max-h-[90vh] flex-col md:flex-row">
          <MediaStage files={post.files} caption={post.caption} />

          <div className="flex min-h-0 w-full flex-1 flex-col md:w-[380px] md:flex-none">
            <div className="flex items-center gap-2 border-b border-border/50 px-4 py-3">
              <PlatformBadge platform={post.platform} iconOnly className="shrink-0" />
              <span className="truncate text-sm font-semibold text-foreground">{post.accountName ?? "Channel"}</span>
              {post.story && <Badge tone="blue">Story</Badge>}
              <StatusBadge status={post.status} />
              <PanelNav onPrev={onPrev} onNext={onNext} onClose={onClose} arrows={!editing} />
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
                  <p className="text-[11px] text-muted-foreground">{timeLine(post)}</p>
                  {post.status === "failed" ? (
                    <p role="note" className="panel !p-3 text-xs text-destructive">{post.error ?? "It could not be published."}</p>
                  ) : (
                    post.error && (
                      <p role="note" className="panel !p-3 text-xs text-muted-foreground">
                        {scheduled ? "The last try did not work: " : ""}
                        {post.error}
                      </p>
                    )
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
                  <Button type="button" loading={isPending} onClick={save} className={action}>
                    {scheduled ? "Save" : "Schedule"}
                  </Button>
                  {post.status === "draft" && ownText && (
                    <Button type="button" variant="ghost" disabled={isPending || !changedText} onClick={saveDraft} className={action}>
                      Save draft
                    </Button>
                  )}
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setEditing(false)} className="min-h-[40px]">Discard</Button>
                </>
              ) : (
                <>
                  {can.retry && (
                    <Button type="button" loading={isPending} onClick={() => run(() => retryPostAction({ id: post.id }), "Trying again now.")} className={action}>
                      <RotateCw className="mr-1.5 h-4 w-4" />
                      Retry now
                    </Button>
                  )}
                  {can.reschedule && (
                    <Button type="button" variant="ghost" disabled={isPending} onClick={startEdit} className={action}>
                      <Pencil className="mr-1.5 h-4 w-4" />
                      {scheduled || post.status === "failed" ? (ownText ? "Edit" : "Change time") : "Schedule"}
                    </Button>
                  )}
                  {can.postNow && (
                    <Button type="button" variant="ghost" disabled={isPending} onClick={() => setConfirm("postNow")} className={action}>
                      <Send className="mr-1.5 h-4 w-4" />
                      Post now
                    </Button>
                  )}
                  {can.cancel && (
                    <Button type="button" variant="ghost" disabled={isPending} onClick={() => setConfirm("cancel")} className={`${action} !text-destructive`}>
                      <XCircle className="mr-1.5 h-4 w-4" />
                      {can.cancel === "schedule" ? "Cancel schedule" : "Cancel post"}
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
        open={confirm === "cancel"}
        title={can.cancel === "schedule" ? "Cancel this scheduled post?" : "Cancel this draft?"}
        message="It will not go out. You can schedule it again from Publishing."
        confirmLabel={can.cancel === "schedule" ? "Cancel the schedule" : "Cancel the post"}
        destructive
        busy={isPending}
        onConfirm={() => run(() => cancelPostAction({ id: post.id }), can.cancel === "schedule" ? "The post has been taken off the schedule." : "The draft has been canceled.", onClose)}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "postNow"}
        title="Post this now?"
        message={`It goes live on ${post.accountName ?? "this channel"} straight away. A published post is public and cannot be taken back from here.`}
        confirmLabel="Post now"
        busy={isPending}
        onConfirm={() => run(() => postNowAction({ id: post.id }), "On its way.")}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
