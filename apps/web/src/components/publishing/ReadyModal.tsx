"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Clock, Send, Trash2 } from "lucide-react";
import { preselectedChannels, suggestedTime, validatePostContent, type PlatformKey } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { useToast } from "@/components/ui/Toast";
import { deleteContentAction, postNowAction, savePostsAction } from "@/app/(app)/publishing/actions";
import { MediaStage } from "@/components/posts/MediaStage";
import { PanelNav } from "@/components/posts/PanelNav";
import { PlanLine } from "@/components/journey/PlanLine";
import type { PlanPlace } from "@/lib/plan-places";
import type { PostFile } from "@/components/posts/types";

export interface ReadyPost {
  id: string;
  brandId: string;
  title: string;
  type: string;
  status: string;
  platform: string | null;
  caption: string;
  createdAt: string;
  /** Its place in the plan it was made for. */
  plan: PlanPlace | null;
  files: PostFile[];
}

export interface Channel {
  id: string;
  brandId: string;
  platform: string;
  status: string;
  name: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

interface ReadyModalProps {
  item: ReadyPost;
  channels: Channel[];
  /** Publishing edit access. */
  canManage: boolean;
  /** Owners and admins. */
  canDelete: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onChanged: () => void;
  onClose: () => void;
}

/** Content waiting to go out: look at it, then post it now, put it on the schedule, or delete it. */
export function ReadyModal({ item, channels, canManage, canDelete, onPrev, onNext, onChanged, onClose }: ReadyModalProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const mine = channels.filter((c) => c.brandId === item.brandId);
  const [selected, setSelected] = useState<string[]>(() => preselectedChannels(mine, item.platform));
  const [mode, setMode] = useState<"now" | "schedule" | null>(null);
  const [confirm, setConfirm] = useState<"now" | "delete" | null>(null);
  const [when, setWhen] = useState("");
  // The day the plan gave it, when that is still to come; otherwise an hour from now.
  const day = item.plan?.day ?? null;
  useEffect(() => setWhen(toLocalInput((day ? suggestedTime(day, new Date()) : null) ?? new Date(Date.now() + 60 * 60 * 1000))), [day]);

  const kinds = item.files.map((f) => f.kind);
  const chosen = mine.filter((c) => selected.includes(c.id));
  const problems = chosen.flatMap((c) => {
    const check = validatePostContent(c.platform as PlatformKey, item.caption, kinds);
    return check.ok ? [] : [`${c.name}: ${check.message}`];
  });
  const canSend = chosen.length > 0 && problems.length === 0 && !isPending;
  const names = chosen.map((c) => c.name).join(", ");

  function schedule() {
    if (!when || new Date(when).getTime() < Date.now() + 5 * 60 * 1000) return notify("Choose a time at least 5 minutes from now.", "error");
    startTransition(async () => {
      const res = await savePostsAction({ brandId: item.brandId, accountIds: selected, contentItemId: item.id, mode: "schedule", scheduledFor: new Date(when).toISOString() });
      if (!res.ok) return notify(res.error.message, "error");
      notify(`Scheduled for ${new Date(when).toLocaleString()}.`, "success");
      onClose();
      onChanged();
    });
  }

  function postNow() {
    startTransition(async () => {
      const res = await savePostsAction({ brandId: item.brandId, accountIds: selected, contentItemId: item.id, mode: "draft" });
      setConfirm(null);
      if (!res.ok) return notify(res.error.message, "error");
      const failures: string[] = [];
      for (const id of res.data.postIds) {
        const sent = await postNowAction({ id });
        if (!sent.ok) failures.push(sent.error.message);
      }
      if (failures.length) notify(`Not sent, and kept as a draft: ${[...new Set(failures)].join(" ")}`, "error");
      else notify("On its way.", "success");
      onClose();
      onChanged();
    });
  }

  function remove() {
    startTransition(async () => {
      const res = await deleteContentAction({ id: item.id });
      setConfirm(null);
      if (!res.ok) return notify(res.error.message, "error");
      notify("Deleted.", "success");
      onClose();
      onChanged();
    });
  }

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <>
      <Modal open onClose={onClose} title={item.title} size="2xl" bare>
        <div className="flex max-h-[90vh] flex-col md:flex-row">
          <MediaStage files={item.files} caption={item.caption} />

          <div className="flex min-h-0 w-full flex-1 flex-col md:w-[380px] md:flex-none">
            <div className="flex items-center gap-2 border-b border-border/50 px-4 py-3">
              <PlatformBadge platform={item.platform} iconOnly className="shrink-0" />
              <span className="truncate text-sm font-semibold text-foreground">{item.title}</span>
              <Badge tone="blue" className="shrink-0 capitalize">{item.type}</Badge>
              <PanelNav onPrev={onPrev} onNext={onNext} onClose={onClose} />
            </div>

            <div className="min-h-[96px] flex-1 space-y-3 overflow-y-auto px-4 py-3 md:min-h-0">
              <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{item.caption || "No caption."}</p>
              <PlanLine place={item.plan} />
              <Link href={`/review?item=${item.id}`} className="inline-block text-xs font-semibold text-primary hover:underline">
                Open the content
              </Link>

              {mode && (
                <fieldset className="space-y-2">
                  <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Channels</legend>
                  {mine.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No channel is connected for this brand. <Link href="/settings" className="font-semibold text-primary hover:underline">Connect one</Link>.
                    </p>
                  )}
                  {mine.map((c) => (
                    <label key={c.id} className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                      <input type="checkbox" checked={selected.includes(c.id)} disabled={c.status !== "active"} onChange={() => toggle(c.id)} />
                      <PlatformBadge platform={c.platform} iconOnly />
                      <span className="truncate">{c.name}</span>
                      {c.status !== "active" && <span className="text-muted-foreground">(reconnect first)</span>}
                    </label>
                  ))}
                  {problems.map((p) => (
                    <p key={p} role="note" className="text-xs text-destructive">{p}</p>
                  ))}
                </fieldset>
              )}
              {mode === "schedule" && (
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Date and time (your local time)
                  <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="input w-full font-mono !text-xs" />
                </label>
              )}
            </div>

            <div className="space-y-2 border-t border-border/50 px-4 py-3 empty:hidden">
              {canManage && mode === null && (
                <div className="flex gap-2">
                  <Button type="button" onClick={() => setMode("now")} className="min-h-[40px] flex-1">
                    <Send className="mr-1.5 h-4 w-4" />
                    Post now
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setMode("schedule")} className="min-h-[40px] flex-1">
                    <Clock className="mr-1.5 h-4 w-4" />
                    Schedule
                  </Button>
                </div>
              )}
              {canManage && mode !== null && (
                <div className="flex gap-2">
                  <Button type="button" loading={isPending} disabled={!canSend} onClick={() => (mode === "now" ? setConfirm("now") : schedule())} className="min-h-[40px] flex-1">
                    {mode === "now" ? "Post now" : "Schedule"}
                  </Button>
                  <Button type="button" variant="ghost" disabled={isPending} onClick={() => setMode(null)} className="min-h-[40px]">Back</Button>
                </div>
              )}
              {canManage && mode !== null && (
                <Link href={`/publishing/new?item=${item.id}`} className="block text-center text-[11px] text-muted-foreground hover:text-foreground">
                  More options, such as an Instagram Story
                </Link>
              )}
              {canDelete && mode === null && (
                <Button type="button" variant="ghost" disabled={isPending} onClick={() => setConfirm("delete")} className="min-h-[40px] w-full !text-destructive">
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  Delete post
                </Button>
              )}
            </div>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirm === "now"}
        title="Post this now?"
        message={`It goes live on ${names} straight away. A published post is public and cannot be taken back from here.`}
        confirmLabel="Post now"
        busy={isPending}
        onConfirm={postNow}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title={`Delete “${item.title}”?`}
        message="This removes the content, its comments and its history for everyone. It cannot be undone."
        confirmLabel="Delete for good"
        destructive
        busy={isPending}
        onConfirm={remove}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
