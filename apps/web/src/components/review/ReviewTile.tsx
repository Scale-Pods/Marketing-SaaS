"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDistanceToNowStrict } from "date-fns";
import { Eye, FileText, Image as ImageIcon, MoreHorizontal, Play, Send } from "lucide-react";
import { reviewActions } from "@growth-os/shared";
import { Badge } from "@/components/ui/Badge";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { STATUS_META, initials, itemState, reviewerChoices, viewerOf, type ReviewAccess, type ReviewContentItem, type Reviewer } from "./types";

interface ReviewTileProps {
  item: ReviewContentItem;
  signedUrls: Record<string, string>;
  me: string;
  access: ReviewAccess;
  reviewers: Reviewer[];
  checked: boolean;
  busy: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onSend: (reviewerId: string | undefined) => void;
}

/** One square in the queue: the creative, where it is going, and where it stands. */
export function ReviewTile({ item, signedUrls, me, access, reviewers, checked, busy, onToggle, onOpen, onSend }: ReviewTileProps) {
  const first = item.media[0];
  const thumb = first?.thumb_path ? signedUrls[first.thumb_path] : undefined;
  const url = first ? signedUrls[first.path] : undefined;
  const name = item.title ?? "post";
  // A status worth seeing at a glance; a post that is simply ready shows what kind it is instead.
  const meta = item.status === "ready" || item.status === "draft" ? null : STATUS_META[item.status];
  const canSend = reviewActions(itemState(item), viewerOf(me, access)).send;

  return (
    <div className={`group relative aspect-square overflow-hidden rounded-lg bg-fill-tertiary ${checked ? "ring-2 ring-primary" : ""}`}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${name}`}
        className="absolute inset-0 h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        {first?.kind === "video" && url ? (
          <>
            <video src={url} poster={thumb} muted playsInline preload="metadata" className="h-full w-full object-cover" />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white">
                <Play className="h-4 w-4" fill="currentColor" />
              </span>
            </span>
          </>
        ) : first?.kind === "image" && (thumb ?? url) ? (
          <img src={thumb ?? url} alt="" className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
        ) : first ? (
          <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-muted-foreground">
            {first.kind === "pdf" ? <FileText className="h-7 w-7" /> : <ImageIcon className="h-7 w-7" />}
            <span className="text-[11px] font-semibold uppercase">{first.kind}</span>
          </span>
        ) : (
          <span className="flex h-full w-full items-center justify-center p-3">
            <span className="line-clamp-4 text-center text-xs leading-relaxed text-foreground">
              {item.post_caption || item.body || item.title || "No caption text."}
            </span>
          </span>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/50">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
            <Eye className="h-3.5 w-3.5" /> View post
          </span>
        </span>
      </button>

      <span className="pointer-events-none absolute left-1.5 top-1.5">
        <PlatformBadge platform={item.platform} size="sm" />
      </span>
      {/* A solid backing, so the chip can be read over a bright picture. */}
      <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-lg bg-[var(--background)]">
        {meta ? (
          <Badge tone={meta.tone}>
            {meta.label}
          </Badge>
        ) : (
          <Badge tone="grey" className="capitalize">
            {item.type}
          </Badge>
        )}
      </span>

      <label className="absolute bottom-1.5 left-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-[var(--background)]">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select ${name}`} className="h-4 w-4 accent-primary" />
      </label>

      <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1">
        {item.status === "in_review" && item.approvalStep && (
          <span title={`Waiting at step ${item.approvalStep.step}: ${item.approvalStep.name}`} className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            Step {item.approvalStep.step}/{item.approvalStep.steps}
          </span>
        )}
        {item.status === "in_review" && !item.approvalStep && item.reviewerName && (
          <span
            title={`With ${item.reviewerName} for review`}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-ctaText"
          >
            {initials(item.reviewerName)}
          </span>
        )}
        <span className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white" title={new Date(item.created_at).toLocaleString()} suppressHydrationWarning>
          {formatDistanceToNowStrict(new Date(item.created_at), { addSuffix: true })}
        </span>
        {canSend && <SendMenu name={name} choices={reviewerChoices(reviewers, item, me, access)} firstStep={access.stepNames[0]} busy={busy} onSend={onSend} />}
      </span>
    </div>
  );
}

/** The ⋯ on a tile. Drawn onto the page body, because a tile clips anything that sticks out of it. */
function SendMenu({ name, choices, firstStep, busy, onSend }: { name: string; choices: Reviewer[]; firstStep?: string; busy: boolean; onSend: (reviewerId: string | undefined) => void }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector("button")?.focus();
    const close = () => setAt(null);
    // The menu is placed once, so it closes when the page moves under it, but not when its own list is scrolled.
    const onScroll = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) close();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [at]);

  function toggle() {
    if (at) return setAt(null);
    const r = button.current!.getBoundingClientRect();
    // Open upwards: the button sits at the bottom of its tile.
    const height = 44 + (choices.length + 1) * 36;
    setAt({ top: Math.max(8, r.top - height - 6), left: Math.max(8, Math.min(r.right - 240, window.innerWidth - 248)) });
  }

  function pick(reviewerId: string | undefined) {
    setAt(null);
    onSend(reviewerId);
  }

  const row = "flex min-h-[36px] w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm text-foreground hover:bg-fill-secondary disabled:opacity-60";
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-expanded={Boolean(at)}
        aria-label={`Send ${name} for review`}
        title="Send for review"
        className="flex h-6 w-6 items-center justify-center rounded-md bg-black/60 text-white"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {at &&
        createPortal(
          <div ref={menu} className="card fixed z-[60] max-h-72 w-60 overflow-y-auto !p-1.5" style={at}>
            <p className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <Send className="h-3 w-3" /> Send for review to
            </p>
            <button type="button" disabled={busy} onClick={() => pick(undefined)} className={row}>
              {firstStep ? `Step 1: ${firstStep}` : "Anyone who can approve"}
            </button>
            {choices.map((r) => (
              <button key={r.userId} type="button" disabled={busy} onClick={() => pick(r.userId)} className={row}>
                <span className="truncate">{r.name}</span>
                <span className="shrink-0 text-[11px] capitalize text-muted-foreground">{r.role}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
