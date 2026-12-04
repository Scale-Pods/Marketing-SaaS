"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ExternalLink,
  RotateCw,
  Calendar,
  XCircle,
  AlertCircle,
  FileText,
  Clock,
  Plus,
  CheckCircle2,
  Image as ImageIcon,
  Send,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { retryPostAction, cancelPostAction, reschedulePostAction, postNowAction } from "@/app/publishing/actions";
import type { ScheduledPost, SocialAccount } from "@growth-os/db";

export interface PublishingPostItem extends ScheduledPost {
  account?: SocialAccount;
  error?: string | null;
}

/** Content that can be published now and has nothing on the schedule yet. */
export interface ReadyItem {
  id: string;
  title: string;
  type: string;
  status: string;
  caption: string;
}

interface PublishingConsoleProps {
  posts: PublishingPostItem[];
  ready: ReadyItem[];
  approvalRequired: boolean;
  /** The post a notification link points at (?post=), opened straight away. */
  openPost?: PublishingPostItem | null;
  /** The link pointed at a post that is gone or not visible to this person. */
  openPostMissing?: boolean;
}

type FilterTab = "all" | "published" | "scheduled" | "failed" | "draft";

export function PublishingConsole({ posts, ready, approvalRequired, openPost = null, openPostMissing = false }: PublishingConsoleProps) {
  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [selectedPost, setSelectedPost] = useState<PublishingPostItem | null>(null);
  const [actionPending, setActionPending] = useState(false);
  // The new time picked in the details window, in the browser's own time zone.
  const [when, setWhen] = useState("");
  const toast = useToast();
  // Times are written in the browser's own zone and format, which the server cannot know.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const router = useRouter();
  // Keyed on the id only: a refresh of the same page must not reopen a window the person closed.
  useEffect(() => {
    if (openPost) setSelectedPost(openPost);
  }, [openPost?.id]);

  /** Close the details window, and drop the link's ?post= so opening the same notification works again. */
  const closeDetails = () => {
    setSelectedPost(null);
    if (openPost) router.replace("/publishing", { scroll: false });
  };

  // Tab counts
  const counts = {
    all: posts.length,
    published: posts.filter((p) => p.status === "published").length,
    scheduled: posts.filter((p) => p.status === "scheduled").length,
    failed: posts.filter((p) => p.status === "failed").length,
    draft: posts.filter((p) => p.status === "draft").length,
  };

  const filteredPosts = posts.filter((p) => {
    if (activeTab === "all") return true;
    return p.status === activeTab;
  });

  /** Run one server action, say how it went, and close the details window when it worked. */
  const run = async (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, success: string) => {
    setActionPending(true);
    try {
      const res = await action();
      if (res.ok) {
        toast.notify(success, "success");
        closeDetails();
      } else {
        toast.notify(res.error.message, "error");
      }
    } catch {
      toast.notify("Something went wrong. Please try again.", "error");
    } finally {
      setActionPending(false);
    }
  };

  const handleSchedule = (postId: string) => {
    if (!when || new Date(when).getTime() < Date.now() + 5 * 60 * 1000) {
      toast.notify("Choose a time at least 5 minutes from now.", "error");
      return;
    }
    void run(() => reschedulePostAction({ id: postId, scheduledFor: new Date(when).toISOString() }), "Scheduled.");
  };

  return (
    <div className="space-y-6">
      {openPostMissing && (
        <p role="alert" className="rounded-xl border border-glass-border bg-panel/60 p-3 text-xs text-muted-foreground">
          That post is no longer here. It may have been deleted, or it belongs to another workspace.
        </p>
      )}

      {/* Content waiting to be put on the schedule */}
      {ready.length > 0 && (
        <section aria-labelledby="ready-heading" className="space-y-3">
          <div>
            <h2 id="ready-heading" className="text-sm font-bold text-foreground">
              Ready to publish
            </h2>
            <p className="text-xs text-muted-foreground">{approvalRequired ? "Approved posts that are not scheduled yet." : "Finished posts that are not scheduled yet."}</p>
          </div>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ready.map((r) => (
              <li key={r.id} className="card flex flex-col justify-between gap-3 border border-border/60 p-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-foreground">{r.title}</span>
                    <Badge tone={r.status === "approved" ? "green" : "blue"} className="capitalize">
                      {r.status}
                    </Badge>
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{r.caption || r.type}</p>
                </div>
                <Link href={`/publishing/new?item=${r.id}`} className="btn-primary inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl text-xs">
                  <Send className="h-3.5 w-3.5" />
                  Schedule or post
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/60 pb-3">
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-panel border border-border/60 overflow-x-auto max-w-full">
          {(
            [
              { key: "all", label: "All", count: counts.all },
              { key: "published", label: "Published", count: counts.published },
              { key: "scheduled", label: "Scheduled", count: counts.scheduled },
              { key: "failed", label: "Failed", count: counts.failed },
              { key: "draft", label: "Drafts", count: counts.draft },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                  isActive
                    ? "bg-primary text-background shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-fill-tertiary"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    isActive
                      ? "bg-background/20 text-background"
                      : "bg-fill-secondary text-muted-foreground"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <Link
          href="/publishing/new"
          className="btn-primary text-xs px-3.5 py-2 inline-flex items-center gap-1.5 rounded-xl shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>New Post</span>
        </Link>
      </div>

      {/* Grid of Post Tiles */}
      {filteredPosts.length === 0 ? (
        <EmptyState
          icon={<FileText className="w-8 h-8" />}
          title={`No ${activeTab === "all" ? "" : activeTab} posts`}
          hint={
            activeTab === "failed"
              ? "All recent deliveries succeeded without errors."
              : activeTab === "published"
              ? "Posts will appear here once they are published to your channels."
              : "Create a post or draft to start building your campaign queue."
          }
          action={
            <Link
              href="/publishing/new"
              className="btn-primary text-xs px-4 py-2 inline-flex items-center gap-1.5 rounded-xl shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create post</span>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredPosts.map((post) => {
            const hasMedia = Array.isArray(post.media) && post.media.length > 0;
            const timeStr = post.scheduled_for || post.published_at || post.created_at;
            const formattedTime = new Date(timeStr).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            });

            return (
              <div
                key={post.id}
                onClick={() => {
                  setWhen("");
                  setSelectedPost(post);
                }}
                className="card p-5 hover:border-primary/40 hover:shadow-xl hover:-translate-y-0.5 transition-all duration-200 cursor-pointer flex flex-col justify-between group space-y-4 bg-gradient-to-b from-card to-card/90"
              >
                <div className="space-y-3.5">
                  {/* Top Bar: Platform & Status */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <PlatformBadge platform={post.account?.platform || "linkedin"} size="sm" />
                      <span className="text-xs font-bold text-foreground truncate">
                        {post.account?.display_name || "Channel"}
                      </span>
                    </div>
                    <StatusBadge status={post.status} />
                  </div>

                  {/* Image Placeholder */}
                  <div className="w-full h-36 rounded-xl bg-panel/70 border border-border/70 flex items-center justify-center text-muted-foreground relative overflow-hidden group-hover:border-primary/30 transition-all shadow-inner">
                    {hasMedia ? (
                      <div className="flex items-center gap-2 text-xs text-foreground font-medium">
                        <ImageIcon className="w-5 h-5 text-primary" />
                        <span>{post.media.length} attached {post.media.length === 1 ? "asset" : "assets"}</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 text-xs text-muted-foreground/60">
                        <ImageIcon className="w-6 h-6 text-muted-foreground/40" />
                        <span className="font-medium text-[11px]">Text Post</span>
                      </div>
                    )}
                  </div>

                  {/* Caption snippet */}
                  <p className="text-xs text-foreground/90 line-clamp-3 leading-relaxed group-hover:text-foreground transition-colors">
                    {post.caption || "No caption text"}
                  </p>
                </div>

                {/* Footer Time & Error hint */}
                <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                  <div className="flex items-center gap-1.5 font-sans">
                    <Clock className="w-3.5 h-3.5 text-muted-foreground/70" />
                    <span>{mounted ? formattedTime : ""}</span>
                  </div>

                  {post.status === "draft" && post.last_error_message && <span className="font-sans font-semibold text-destructive">Needs attention</span>}

                  {post.status === "failed" && (
                    <span className="text-destructive font-semibold flex items-center gap-1 font-sans">
                      <AlertCircle className="w-3 h-3" />
                      Failed
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* DETAIL / PREVIEW MODAL */}
      {selectedPost && (
        <Modal
          open={!!selectedPost}
          onClose={closeDetails}
          title="Post Details & Controls"
          size="lg"
        >
          <div className="space-y-5 pt-2">
            {/* Header info */}
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-panel/60 border border-border/60">
              <div className="flex items-center gap-2.5">
                <PlatformBadge
                  platform={selectedPost.account?.platform || "linkedin"}
                  size="md"
                />
                <div>
                  <div className="text-xs font-bold text-foreground">
                    {selectedPost.account?.display_name || "Connected Channel"}
                  </div>
                  <div className="text-[10px] text-muted-foreground capitalize">
                    {selectedPost.account?.platform || "Platform"}
                  </div>
                </div>
              </div>

              <StatusBadge status={selectedPost.status} />
            </div>

            {/* Error Message if failed */}
            {selectedPost.status === "failed" && (
              <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-sm">
                  <AlertCircle className="w-4 h-4" />
                  <span>Delivery Failure Reason</span>
                </div>
                <p className="text-xs leading-relaxed">
                  {selectedPost.last_error_message ||
                    selectedPost.error ||
                    "Authentication expired or API rate limit exceeded. Please reconnect channel."}
                </p>
              </div>
            )}

            {/* Why a post came off the schedule */}
            {selectedPost.status !== "failed" && selectedPost.last_error_message && (
              <p role="note" className="flex items-start gap-1.5 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {selectedPost.last_error_message}
              </p>
            )}

            {/* Full Caption */}
            <div>
              <div className="text-xs font-semibold text-muted-foreground mb-1.5">
                Caption
              </div>
              <div className="p-4 rounded-xl border border-border/60 bg-panel text-xs text-foreground whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
                {selectedPost.caption || "No caption text"}
              </div>
            </div>

            {/* Live Link if post_url exists */}
            {selectedPost.post_url && (
              <div className="p-3 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Live on platform</span>
                </div>
                <a
                  href={selectedPost.post_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                >
                  <span>Open live post</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {/* Actions for different states */}
            <div className="space-y-3 border-t border-border/40 pt-4">
              <div className="text-xs text-muted-foreground">
                {selectedPost.scheduled_for
                  ? `Scheduled: ${new Date(selectedPost.scheduled_for).toLocaleString()}`
                  : `Created: ${new Date(selectedPost.created_at).toLocaleDateString()}`}
                {selectedPost.content_item_id && (
                  <>
                    {" · "}
                    <Link href={`/review?item=${selectedPost.content_item_id}`} className="font-semibold text-primary hover:underline">
                      Open the content
                    </Link>
                  </>
                )}
              </div>

              {["draft", "scheduled", "canceled"].includes(selectedPost.status) && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                    Date and time (your local time)
                    <input
                      type="datetime-local"
                      value={when}
                      onChange={(e) => setWhen(e.target.value)}
                      className="min-h-[40px] rounded-xl border border-border bg-panel px-3 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={actionPending || !when}
                    onClick={() => handleSchedule(selectedPost.id)}
                    className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border px-3.5 text-xs disabled:opacity-50"
                  >
                    <Calendar className="h-3.5 w-3.5 text-secondary" />
                    {selectedPost.status === "scheduled" ? "Reschedule" : "Schedule"}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                {["draft", "scheduled", "canceled"].includes(selectedPost.status) && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void run(() => postNowAction({ id: selectedPost.id }), "On its way. This page shows the result.")}
                    className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs shadow-sm"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Post now
                  </button>
                )}

                {selectedPost.status === "failed" && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void run(() => retryPostAction({ id: selectedPost.id }), "Trying again now.")}
                    className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs shadow-sm"
                  >
                    <RotateCw className={`h-3.5 w-3.5 ${actionPending ? "animate-spin" : ""}`} />
                    Retry
                  </button>
                )}

                {["draft", "scheduled"].includes(selectedPost.status) && (
                  <button
                    type="button"
                    disabled={actionPending}
                    onClick={() => void run(() => cancelPostAction({ id: selectedPost.id }), "The post has been canceled.")}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-destructive/20 px-3.5 text-xs text-destructive hover:bg-destructive/10"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel post
                  </button>
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
