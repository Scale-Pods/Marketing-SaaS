"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";
import { AlertCircle, CheckCircle2, Clock, PencilLine, Send, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { PostModal } from "@/components/posts/PostModal";
import { PostTile } from "@/components/posts/PostTile";
import { toneColor, type PostView } from "@/components/posts/types";
import { useRefreshWhileSending } from "@/components/posts/use-refresh-while-sending";
import { plannedSlots, type PlannedSlot } from "@growth-os/shared";
import { savePostsAction } from "@/app/(app)/publishing/actions";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { ReadyModal, type Channel, type ReadyPost } from "./ReadyModal";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "published", label: "Published" },
  { key: "scheduled", label: "Scheduled" },
  { key: "failed", label: "Failed" },
  { key: "draft", label: "Drafts" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

const ICONS = { published: CheckCircle2, scheduled: Clock, publishing: Spinner, failed: AlertCircle, draft: PencilLine, canceled: XCircle };
const GRID = "grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6";

/** When it went out, when it will, or else when it was made. */
const momentOf = (p: PostView) => (p.status === "published" ? p.publishedAt : p.status === "scheduled" || p.status === "publishing" ? p.scheduledFor : null) ?? p.createdAt;

interface PublishingViewProps {
  posts: PostView[];
  ready: ReadyPost[];
  channels: Channel[];
  approvalRequired: boolean;
  canManage: boolean;
  canDelete: boolean;
  /** The post a notification link points at (?post=), opened straight away. */
  openPost?: PostView | null;
  /** The link pointed at a post that is gone or not visible to this person. */
  openPostMissing?: boolean;
}

export function PublishingView({ posts, ready, channels, approvalRequired, canManage, canDelete, openPost = null, openPostMissing = false }: PublishingViewProps) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [readyId, setReadyId] = useState<string | null>(null);
  // Times are written in the browser's own zone, which the server does not know.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useRefreshWhileSending(posts);
  // Keyed on the id only: a refresh of the same page must not reopen a window the person closed.
  useEffect(() => {
    if (openPost) setOpenId(openPost.id);
  }, [openPost?.id]);

  const shown = filter === "all" ? posts : posts.filter((p) => p.status === filter || (filter === "scheduled" && p.status === "publishing"));
  const count = (key: Filter) => (key === "all" ? posts.length : posts.filter((p) => p.status === key || (key === "scheduled" && p.status === "publishing")).length);

  const index = shown.findIndex((p) => p.id === openId);
  // A post stays open even when a change moves it out of the chosen filter; a linked one may belong to another brand.
  const selected = posts.find((p) => p.id === openId) ?? (openPost?.id === openId ? openPost : null);
  const readyIndex = ready.findIndex((r) => r.id === readyId);
  const readyItem = readyIndex >= 0 ? ready[readyIndex]! : null;

  // Several posts of a plan can go on the schedule together, each on the day the plan gave it.
  const { notify } = useToast();
  const [slots, setSlots] = useState<PlannedSlot[] | null>(null);
  const [isPending, startTransition] = useTransition();
  const plannable = () => plannedSlots(ready.map((r) => ({ id: r.id, brandId: r.brandId, platform: r.platform, caption: r.caption, kinds: r.files.map((f) => f.kind), day: r.plan?.day ?? null })), channels, new Date());
  const canPlan = mounted && canManage ? plannable().length : 0;

  function scheduleAll(chosen: PlannedSlot[]) {
    startTransition(async () => {
      const failed: string[] = [];
      for (const s of chosen) {
        const res = await savePostsAction({ brandId: s.brandId, accountIds: s.channelIds, contentItemId: s.id, mode: "schedule", scheduledFor: s.when.toISOString() });
        if (!res.ok) failed.push(`${ready.find((r) => r.id === s.id)?.title}: ${res.error.message}`);
      }
      setSlots(null);
      const done = chosen.length - failed.length;
      if (done > 0) notify(`${done} ${done === 1 ? "post is" : "posts are"} on the schedule.`, "success");
      if (failed.length) notify(`Not scheduled. ${failed.join(" ")}`, "error");
      router.refresh();
    });
  }

  const closePost = () => {
    setOpenId(null);
    // Drop the link's ?post= so opening the same notification works again.
    if (openPost) router.replace("/publishing", { scroll: false });
  };

  return (
    <div className="space-y-8">
      {openPostMissing && (
        <p role="alert" className="panel !p-3 text-xs text-muted-foreground">
          That post is no longer here. It may have been deleted, or it belongs to another workspace.
        </p>
      )}

      <section aria-labelledby="ready-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="ready-heading" className="text-base font-semibold text-foreground">Ready to publish</h2>
            <p className="text-xs text-muted-foreground">{approvalRequired ? "Approved posts that are not scheduled yet." : "Finished posts that are not scheduled yet."}</p>
          </div>
          {canPlan > 1 && (
            <Button variant="ghost" onClick={() => setSlots(plannable())} className="min-h-[40px]">
              <Clock className="mr-1.5 h-4 w-4" /> Schedule {canPlan} on their planned days
            </Button>
          )}
        </div>
        {ready.length === 0 ? (
          <EmptyState
            icon={<Send className="h-7 w-7" />}
            title="Nothing waiting"
            hint={approvalRequired ? "Approve posts in Creative Review. They land here once approved." : "Finished posts land here."}
            action={
              <Link href="/review" className="btn-ghost inline-flex min-h-[40px] items-center rounded-xl px-4 text-xs">
                Open Creative Review
              </Link>
            }
          />
        ) : (
          <ul className={GRID}>
            {ready.map((r) => (
              <li key={r.id}>
                <PostTile
                  platform={r.platform}
                  file={r.files[0]}
                  text={r.caption || r.title}
                  label={`Ready to publish: ${r.title}`}
                  topRight={<span className="rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold capitalize text-white">{r.type}</span>}
                  bottomRight={mounted ? formatDistanceToNowStrict(new Date(r.createdAt), { addSuffix: true }) : undefined}
                  onOpen={() => setReadyId(r.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="activity-heading" className="space-y-3">
        <h2 id="activity-heading" className="text-base font-semibold text-foreground">Recent activity</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(f.key)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-white" : "border-border bg-[var(--fill-secondary)] text-foreground"
                }`}
              >
                {f.label}
                <span className={`rounded-full px-1.5 text-[10px] ${active ? "bg-white/25" : "bg-[var(--fill-tertiary)]"}`}>{count(f.key)}</span>
              </button>
            );
          })}
        </div>
        {shown.length === 0 ? (
          <EmptyState icon={<Clock className="h-6 w-6" />} title={posts.length === 0 ? "No publish activity yet" : "Nothing matches this filter"} />
        ) : (
          <ul className={GRID}>
            {shown.map((p) => {
              const Icon = ICONS[p.status];
              const at = momentOf(p);
              return (
                <li key={p.id} title={mounted ? new Date(at).toLocaleString() : undefined}>
                  <PostTile
                    platform={p.platform}
                    file={p.files[0]}
                    text={p.caption || "Untitled post"}
                    label={`${p.accountName ?? "Post"}, ${p.status}: ${p.caption || "Untitled post"}`}
                    topRight={
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black/60" style={{ color: toneColor(p.status) }}>
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                    }
                    bottomLeft={
                      p.status === "draft" && p.error ? (
                        <span className="rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-orange)]">Needs attention</span>
                      ) : p.story ? (
                        <span className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">Story</span>
                      ) : undefined
                    }
                    bottomRight={mounted ? formatDistanceToNowStrict(new Date(at), { addSuffix: true }) : undefined}
                    onOpen={() => setOpenId(p.id)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={slots !== null}
        title={`Schedule ${slots?.length ?? 0} posts?`}
        message="They go out on their own at these times. You can move or cancel each one until then."
        confirmLabel="Schedule them"
        busy={isPending}
        onConfirm={() => slots && scheduleAll(slots)}
        onCancel={() => setSlots(null)}
      >
        <ul className="mt-3 max-h-60 space-y-2 overflow-y-auto">
          {(slots ?? []).map((s) => (
            <li key={s.id} className="panel !p-3 text-xs text-muted-foreground">
              <span className="block text-sm font-semibold text-foreground">{ready.find((r) => r.id === s.id)?.title}</span>
              {s.when.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {channels.filter((c) => s.channelIds.includes(c.id)).map((c) => c.name).join(", ")}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
      {selected && (
        <PostModal
          key={selected.id}
          post={selected}
          canManage={canManage}
          onPrev={index > 0 ? () => setOpenId(shown[index - 1]!.id) : undefined}
          onNext={index >= 0 && index < shown.length - 1 ? () => setOpenId(shown[index + 1]!.id) : undefined}
          onChanged={() => router.refresh()}
          onClose={closePost}
        />
      )}
      {readyItem && (
        <ReadyModal
          key={readyItem.id}
          item={readyItem}
          channels={channels}
          canManage={canManage}
          canDelete={canDelete}
          onPrev={readyIndex > 0 ? () => setReadyId(ready[readyIndex - 1]!.id) : undefined}
          onNext={readyIndex < ready.length - 1 ? () => setReadyId(ready[readyIndex + 1]!.id) : undefined}
          onChanged={() => router.refresh()}
          onClose={() => setReadyId(null)}
        />
      )}
    </div>
  );
}
