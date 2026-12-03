"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import {
  CheckCircle2,
  CheckSquare,
  FileText,
  Image as ImageIcon,
  Layers,
  RotateCcw,
} from "lucide-react";
import type { Brand, ContentItem } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { decideReviewAction } from "@/app/review/actions";
import {
  ReviewPreviewModal,
  type ReviewAccess,
  type ReviewAttachment,
  type ReviewCommentItem,
  type ReviewContentItem,
  type Reviewer,
} from "./ReviewPreviewModal";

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

const PLATFORMS = ["all", "instagram", "linkedin", "facebook", "x", "youtube"] as const;
const TYPES = ["all", "image", "carousel", "caption", "video"] as const;
const STATUSES = [
  { key: "all", label: "All" },
  { key: "ready", label: "Ready" },
  { key: "in_review", label: "In review" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Sent back" },
] as const;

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

export function ReviewView({
  brands,
  defaultBrandId,
  items,
  signedUrls,
  me,
  access,
  reviewers,
  commentsByItem,
  attachmentsByItem,
  sentToMe,
  linkedId,
}: ReviewViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [onlyMine, setOnlyMine] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  // Always the latest copy of the item, so the preview shows its new status after a refresh.
  const previewItem = items.find((i) => i.id === previewId) ?? null;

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
    setSelectedBrandId(target.brand_id);
    setPreviewId(target.id);
  }, [linkedId, items, notify]);

  function closePreview() {
    setPreviewId(null);
    if (linkedId) router.replace("/review", { scroll: false });
  }

  const brandName =
    brands.find((b) => b.id === selectedBrandId)?.name ?? "Brand";

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (selectedBrandId && item.brand_id !== selectedBrandId) return false;
      if (platformFilter !== "all" && item.platform !== platformFilter)
        return false;
      if (typeFilter !== "all" && item.type !== typeFilter) return false;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (onlyMine && !sentToMe.includes(item.id)) return false;
      return true;
    });
  }, [items, selectedBrandId, platformFilter, typeFilter, statusFilter, onlyMine, sentToMe]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<CheckSquare className="h-5 w-5" />}
        title="Create a brand first"
        hint="Creative Review shows posts belonging to your workspace brands."
      />
    );
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  // Only items that are waiting for review can be decided; the database checks everything else again.
  const inReviewIds = selectedIds.filter((id) => items.find((i) => i.id === id)?.status === "in_review");
  const canDecide = access.level >= 3;

  function decide(decision: "approve" | "send_back") {
    startTransition(async () => {
      const res = await decideReviewAction({ itemIds: inReviewIds, decision });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      const verb = decision === "approve" ? "Approved" : "Sent back";
      if (res.data.failedCount > 0) {
        const why = res.data.results.find((r) => !r.ok)?.error ?? "";
        notify(`${verb} ${res.data.done}. ${res.data.failedCount} could not be changed: ${why}`, "error");
      } else {
        notify(`${verb} ${res.data.done} ${res.data.done === 1 ? "post" : "posts"}`, "success");
      }
      setSelectedIds([]);
      router.refresh();
    });
  }

  function handleBulkApprove() {
    decide("approve");
  }

  function handleBulkSendBack() {
    decide("send_back");
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-4 bg-gradient-to-br from-card via-card to-primary/5 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="review-brand" className="text-xs font-semibold text-foreground">
              Brand
            </label>
            <select
              id="review-brand"
              value={selectedBrandId}
              onChange={(e) => {
                setSelectedBrandId(e.target.value);
                setSelectedIds([]);
              }}
              className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="review-platform" className="text-xs font-semibold text-foreground">
              Platform
            </label>
            <select
              id="review-platform"
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p} className="capitalize">
                  {p === "all" ? "All platforms" : p}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="review-type" className="text-xs font-semibold text-foreground">
              Type
            </label>
            <select
              id="review-type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {TYPES.map((t) => (
                <option key={t} value={t} className="capitalize">
                  {t === "all" ? "All types" : t}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="review-status" className="text-xs font-semibold text-foreground">
              Status
            </label>
            <select
              id="review-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {STATUSES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-foreground">
          <input
            type="checkbox"
            checked={onlyMine}
            onChange={(e) => setOnlyMine(e.target.checked)}
            className="h-4 w-4 accent-primary"
          />
          Sent to me
          <span className="font-normal text-muted-foreground">({sentToMe.length} waiting)</span>
        </label>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2.5">
            <span className="text-xs font-semibold text-foreground">
              {selectedIds.length} selected
              {inReviewIds.length !== selectedIds.length && (
                <span className="ml-1.5 font-normal text-muted-foreground">
                  ({inReviewIds.length} waiting for review)
                </span>
              )}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                onClick={handleBulkApprove}
                loading={isPending}
                disabled={!canDecide || inReviewIds.length === 0}
                className="min-h-[40px]"
              >
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
                Approve
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={handleBulkSendBack}
                disabled={isPending || !canDecide || inReviewIds.length === 0}
                className="min-h-[40px]"
              >
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Send back
              </Button>
            </div>
          </div>
        )}
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-5 w-5" />}
          title="Nothing to review yet"
          hint="Generate posts in AI Studio or Carousel Studio and save them to Content to review them here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const checked = selectedIds.includes(item.id);
            const first = item.media?.[0];
            const imgPath = first ? first.thumb_path ?? first.path : null;
            const imgUrl = imgPath ? signedUrls[imgPath] : undefined;
            const meta = STATUS_META[item.status];

            return (
              <Card
                key={item.id}
                className={`group flex flex-col justify-between overflow-hidden p-0 transition-all duration-200 ${
                  checked
                    ? "border-primary ring-2 ring-primary/40"
                    : "hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
                }`}
              >
                <div className="relative">
                  <label className="absolute left-3 top-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-background/85 backdrop-blur-sm border border-border/60">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(item.id)}
                      aria-label={`Select ${item.title ?? "post"}`}
                      className="h-4 w-4 accent-primary"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => setPreviewId(item.id)}
                    className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {item.type === "caption" ? (
                      <div className="flex h-48 flex-col justify-end border-b border-border/50 bg-gradient-to-br from-fill-tertiary via-card to-primary/5 p-4 pt-12">
                        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-primary">
                          <FileText className="h-4 w-4" />
                          <span>Caption</span>
                        </div>
                        <p className="line-clamp-3 text-xs leading-relaxed text-foreground">
                          {item.body ?? item.title ?? "No caption text."}
                        </p>
                      </div>
                    ) : imgUrl ? (
                      <div className="h-48 overflow-hidden border-b border-border/50 bg-fill-tertiary">
                        <img
                          src={imgUrl}
                          alt={item.title ?? "Review asset"}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      </div>
                    ) : (
                      <div className="flex h-48 items-center justify-center border-b border-border/50 bg-fill-tertiary text-muted-foreground">
                        {item.type === "carousel" ? (
                          <Layers className="h-7 w-7" />
                        ) : (
                          <ImageIcon className="h-7 w-7" />
                        )}
                      </div>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setPreviewId(item.id)}
                  className="space-y-2.5 p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {item.platform && (
                        <Badge tone="blue" className="capitalize">
                          {item.platform}
                        </Badge>
                      )}
                      {item.type === "carousel" && (
                        <Badge tone="grey">{item.media.length} slides</Badge>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(item.created_at), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>

                  <h3 className="line-clamp-2 text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                    {item.title ?? "Untitled post"}
                  </h3>
                </button>
              </Card>
            );
          })}
        </div>
      )}

      <ReviewPreviewModal
        item={previewItem}
        brandName={brandName}
        signedUrls={signedUrls}
        comments={previewItem ? commentsByItem[previewItem.id] ?? [] : []}
        attachments={previewItem ? attachmentsByItem[previewItem.id] ?? [] : []}
        me={me}
        access={access}
        reviewers={reviewers}
        onChanged={() => router.refresh()}
        onClose={closePreview}
      />
    </div>
  );
}
