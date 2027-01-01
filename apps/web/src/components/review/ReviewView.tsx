"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, CheckSquare, Clock, PenLine, RotateCcw, Upload, Wand2 } from "lucide-react";
import { approveBlocker, inReviewTab, type ReviewTab } from "@growth-os/shared";
import type { Brand } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { MetricTile } from "@/components/ui/MetricTile";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { decideReviewAction, submitForReviewAction } from "@/app/(app)/review/actions";
import { ImportModal } from "./ImportModal";
import { ReviewPreviewModal } from "./ReviewPreviewModal";
import { ReviewTile } from "./ReviewTile";
import { itemState, viewerOf, type ReviewAccess, type ReviewAttachment, type ReviewCommentItem, type ReviewContentItem, type Reviewer } from "./types";

interface ReviewViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  items: ReviewContentItem[];
  signedUrls: Record<string, string>;
  /** The signed-in person, what they may do here, and who can be asked to review. */
  me: string;
  access: ReviewAccess;
  reviewers: Reviewer[];
  commentsByItem: Record<string, ReviewCommentItem[]>;
  attachmentsByItem: Record<string, ReviewAttachment[]>;
  /** Items with a review request addressed to this person that is still waiting. */
  sentToMe: string[];
  /** The post a notification link points at, to open straight away. */
  linkedId: string | null;
}

const PLATFORMS = [
  { key: "all", label: "All platforms" },
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "x", label: "X" },
  { key: "youtube", label: "YouTube" },
];
const TYPES = [
  { key: "all", label: "All types" },
  { key: "image", label: "Image" },
  { key: "carousel", label: "Carousel" },
  { key: "video", label: "Video" },
  { key: "caption", label: "Caption only" },
];
const TABS: { key: ReviewTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "waiting", label: "Ready for review" },
  { key: "sent_back", label: "Sent back" },
  { key: "approved", label: "Approved" },
];
/** The database takes at most this many in one decision. */
const BULK_MAX = 50;

export function ReviewView({ brands, defaultBrandId, items, signedUrls, me, access, reviewers, commentsByItem, attachmentsByItem, sentToMe, linkedId }: ReviewViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [brandId, setBrandId] = useState(defaultBrandId ?? brands[0]?.id ?? "");
  const [platform, setPlatform] = useState("all");
  const [type, setType] = useState("all");
  const [tab, setTab] = useState<ReviewTab>("all");
  const [onlyMine, setOnlyMine] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // Open the linked post once per link; closing it clears the link so the same notification can open it again.
  const openedLink = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedId) {
      openedLink.current = null;
      return;
    }
    if (openedLink.current === linkedId) return;
    openedLink.current = linkedId;
    const target = items.find((i) => i.id === linkedId);
    if (!target) {
      notify("That post was not found. It may have been deleted, or it belongs to another workspace.", "error");
      return;
    }
    setBrandId(target.brand_id);
    setPreviewId(target.id);
  }, [linkedId, items, notify]);

  function closePreview() {
    setPreviewId(null);
    if (linkedId) router.replace("/review", { scroll: false });
  }

  const brandName = brands.find((b) => b.id === brandId)?.name ?? "your brand";
  const ofBrand = items.filter((i) => i.brand_id === brandId && i.status !== "archived");
  const mine = new Set(sentToMe);
  const narrowed = ofBrand.filter(
    (i) => (platform === "all" || i.platform === platform) && (type === "all" || i.type === type) && (!onlyMine || mine.has(i.id)),
  );
  const visible = narrowed.filter((i) => inReviewTab(i.status, tab));
  const count = (t: ReviewTab) => narrowed.filter((i) => inReviewTab(i.status, t)).length;
  const mineCount = ofBrand.filter((i) => mine.has(i.id)).length;

  // The latest copy of the post, so the preview shows its new status after a refresh.
  const preview = items.find((i) => i.id === previewId) ?? null;
  const at = visible.findIndex((i) => i.id === previewId);
  const prevId = at > 0 ? visible[at - 1]!.id : null;
  const nextId = at >= 0 && at < visible.length - 1 ? visible[at + 1]!.id : null;

  // Only what is on screen and may be approved by this person; the database checks it all again.
  const viewer = viewerOf(me, access);
  const approvable = visible.filter((i) => selected.includes(i.id) && approveBlocker(itemState(i), viewer) === null).map((i) => i.id);
  const picked = visible.filter((i) => selected.includes(i.id)).length;

  if (brands.length === 0) {
    return <EmptyState icon={<CheckSquare className="h-5 w-5" />} title="Create a brand first" hint="Creative Review shows the posts of your workspace brands." />;
  }

  function approveSelected() {
    startTransition(async () => {
      const res = await decideReviewAction({ itemIds: approvable.slice(0, BULK_MAX), decision: "approve" });
      if (!res.ok) return notify(res.error.message, "error");
      if (res.data.failedCount > 0) {
        const why = res.data.results.find((r) => !r.ok)?.error ?? "";
        notify(`Approved ${res.data.done}. ${res.data.failedCount} could not be changed: ${why}`, "error");
      } else {
        notify(`Approved ${res.data.done} ${res.data.done === 1 ? "post" : "posts"}`, "success");
      }
      setSelected([]);
      router.refresh();
    });
  }

  function send(itemId: string, reviewerId: string | undefined) {
    startTransition(async () => {
      const res = await submitForReviewAction({ itemId, reviewerId });
      if (!res.ok) return notify(res.error.message, "error");
      notify("Sent for review", "success");
      router.refresh();
    });
  }

  const link = "btn-ghost inline-flex min-h-[40px] items-center gap-1.5";
  const filtering = platform !== "all" || type !== "all";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Creative"
        serifWord="review"
        subtitle={`Approve, send back, replace or revise each post for ${brandName}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {access.canWrite && access.canUpload && (
              <Button type="button" variant="ghost" onClick={() => setImporting(true)} className="min-h-[40px]">
                <Upload className="mr-1.5 h-4 w-4" />
                Import
              </Button>
            )}
            <Link href="/studio" className={link}>
              <Wand2 className="h-4 w-4" />
              Create post
            </Link>
            {access.canWrite && (
              <Link href="/publishing/new" className={link}>
                <PenLine className="h-4 w-4" />
                Write a post
              </Link>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {brands.length > 1 && (
          <select
            aria-label="Brand"
            value={brandId}
            onChange={(e) => {
              setBrandId(e.target.value);
              setSelected([]);
            }}
            className="input !w-auto !text-sm"
          >
            {brands.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        )}
        <select aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)} className="input !w-auto !text-sm">
          {PLATFORMS.map((p) => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </select>
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="input !w-auto !text-sm">
          {TYPES.map((t) => (
            <option key={t.key} value={t.key}>{t.label}</option>
          ))}
        </select>
        {filtering && (
          <button
            type="button"
            onClick={() => {
              setPlatform("all");
              setType("all");
            }}
            className="min-h-[36px] px-2 text-xs font-semibold text-primary hover:underline"
          >
            Clear
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <MetricTile label="Ready for review" value={count("waiting")} icon={<Clock />} accent="blue" />
        <MetricTile label="Sent back" value={count("sent_back")} icon={<RotateCcw />} accent="orange" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`min-h-[36px] rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                tab === t.key ? "bg-primary text-ctaText" : "panel text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label} <span className="tabular-nums opacity-70">{count(t.key)}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            aria-pressed={onlyMine}
            onClick={() => setOnlyMine((v) => !v)}
            className={`min-h-[36px] rounded-xl px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              onlyMine ? "bg-primary text-ctaText" : "panel text-muted-foreground hover:text-foreground"
            }`}
          >
            Sent to me <span className="tabular-nums opacity-70">{mineCount}</span>
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-5 w-5" />}
          title={ofBrand.length === 0 ? "Nothing to review yet" : "No posts match this view"}
          hint={
            ofBrand.length === 0
              ? "Make a post in AI Studio, Carousel Studio or Video Studio and save it: it appears here."
              : "Try another status or clear the filters."
          }
          action={
            ofBrand.length === 0 ? (
              <Link href="/studio" className="btn-primary inline-flex min-h-[40px] items-center">Open AI Studio</Link>
            ) : undefined
          }
        />
      ) : (
        <div className="arrive grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {visible.map((item) => (
            <ReviewTile
              key={item.id}
              item={item}
              signedUrls={signedUrls}
              me={me}
              access={access}
              reviewers={reviewers}
              checked={selected.includes(item.id)}
              busy={isPending}
              onToggle={() => setSelected((s) => (s.includes(item.id) ? s.filter((x) => x !== item.id) : [...s, item.id]))}
              onOpen={() => setPreviewId(item.id)}
              onSend={(reviewerId) => send(item.id, reviewerId)}
            />
          ))}
        </div>
      )}

      {/* Stays at the bottom of the screen, so ticking a post never pushes the grid around. */}
      {picked > 0 && (
        <div role="region" aria-label="Selected posts" className="card sticky bottom-4 z-30 mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-3 !px-4 !py-2.5">
          <span className="text-xs font-semibold text-foreground">
            {picked} selected
            {picked > approvable.length && <span className="font-normal text-muted-foreground"> · {picked - approvable.length} you cannot approve here</span>}
          </span>
          <button type="button" onClick={() => setSelected([])} className="min-h-[36px] text-xs font-semibold text-muted-foreground hover:text-foreground">
            Clear
          </button>
          {approvable.length > 0 && (
            <Button type="button" loading={isPending} onClick={approveSelected} className="min-h-[36px] !py-1.5 !text-xs">
              <CheckCircle2 className="mr-1.5 h-4 w-4" />
              Approve {Math.min(approvable.length, BULK_MAX)} selected
            </Button>
          )}
        </div>
      )}

      <ReviewPreviewModal
        item={preview}
        brandName={brandName}
        signedUrls={signedUrls}
        comments={preview ? commentsByItem[preview.id] ?? [] : []}
        attachments={preview ? attachmentsByItem[preview.id] ?? [] : []}
        me={me}
        access={access}
        reviewers={reviewers}
        onPrev={prevId ? () => setPreviewId(prevId) : undefined}
        onNext={nextId ? () => setPreviewId(nextId) : undefined}
        onChanged={() => router.refresh()}
        onClose={closePreview}
      />

      {importing && (
        <ImportModal
          brandId={brandId}
          brandName={brandName}
          reviewers={reviewers.filter((r) => !access.makerChecker || r.userId !== me)}
          firstStep={access.stepNames[0]}
          onClose={() => setImporting(false)}
          onCreated={() => router.refresh()}
        />
      )}
    </div>
  );
}
