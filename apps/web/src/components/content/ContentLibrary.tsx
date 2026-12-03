"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Factory, Image as ImageIcon, Layers, FileText, Send } from "lucide-react";
import type { ContentItem } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { canOfferPublishing } from "@/lib/publish-rules";

export interface ContentLibraryItem extends ContentItem {
  firstMediaPath: string | null;
  mediaCount: number;
}

interface ContentLibraryProps {
  items: ContentLibraryItem[];
  signedUrls: Record<string, string>;
  /** True on plans where a post must be approved before it can be published. */
  approvalRequired: boolean;
}

const STATUS_FILTERS = ["all", "ready", "draft", "in_review", "approved", "scheduled", "published"] as const;
const TYPE_FILTERS = ["all", "image", "carousel", "caption", "video"] as const;

const STATUS_TONE: Record<ContentItem["status"], BadgeTone> = {
  draft: "grey",
  ready: "blue",
  in_review: "orange",
  approved: "green",
  rejected: "orange",
  scheduled: "blue",
  published: "green",
  archived: "grey",
};

export function ContentLibrary({ items, signedUrls, approvalRequired }: ContentLibraryProps) {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (typeFilter !== "all" && item.type !== typeFilter) return false;
      return true;
    });
  }, [items, statusFilter, typeFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              type="button"
              aria-pressed={statusFilter === st}
              onClick={() => setStatusFilter(st)}
              className={`min-h-[36px] rounded-xl px-3 py-1.5 text-xs font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                statusFilter === st
                  ? "bg-primary text-ctaText"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {st.replace("_", " ")}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by type">
          {TYPE_FILTERS.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={typeFilter === t}
              onClick={() => setTypeFilter(t)}
              className={`min-h-[36px] rounded-xl px-3 py-1.5 text-xs font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                typeFilter === t
                  ? "bg-primary text-ctaText"
                  : "border border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Factory className="h-5 w-5" />}
          title="Nothing here yet."
          hint="Make a post in AI Studio or make this week's posts below."
          action={
            <Link
              href="/studio"
              className="inline-flex min-h-[40px] items-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-ctaText hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Open AI Studio
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const imgUrl = item.firstMediaPath
              ? signedUrls[item.firstMediaPath]
              : undefined;

            return (
              <Card
                key={item.id}
                className="group flex flex-col justify-between gap-0 overflow-hidden bg-gradient-to-b from-card to-card/90 p-0 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg"
              >
                {item.type === "caption" ? (
                  <div className="flex h-48 flex-col justify-between border-b border-border/50 bg-gradient-to-br from-fill-tertiary via-card to-primary/5 p-5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                      <FileText className="h-4 w-4" />
                      <span>Caption post</span>
                    </div>
                    <p className="line-clamp-4 text-sm leading-relaxed text-foreground">
                      {item.body ?? item.title ?? "No caption text."}
                    </p>
                  </div>
                ) : imgUrl ? (
                  <div className="h-48 overflow-hidden border-b border-border/50 bg-fill-tertiary">
                    <img
                      src={imgUrl}
                      alt={item.title ?? "Generated content"}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  </div>
                ) : (
                  <div className="flex h-48 items-center justify-center border-b border-border/50 bg-gradient-to-br from-fill-tertiary to-card text-muted-foreground">
                    {item.type === "carousel" ? (
                      <Layers className="h-8 w-8" />
                    ) : (
                      <ImageIcon className="h-8 w-8" />
                    )}
                  </div>
                )}

                <div className="space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.platform && (
                        <Badge tone="blue" className="capitalize">
                          {item.platform}
                        </Badge>
                      )}
                      <Badge tone={STATUS_TONE[item.status]} className="capitalize">
                        {item.status.replace("_", " ")}
                      </Badge>
                      {item.type === "carousel" && (
                        <Badge tone="grey">{item.mediaCount} slides</Badge>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(item.created_at), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>

                  <h3 className="line-clamp-2 text-base font-semibold leading-snug text-foreground">
                    {item.title ?? "Untitled post"}
                  </h3>

                  {canOfferPublishing(item.status, item.approved_at, approvalRequired) && (
                    <Link
                      href={`/publishing/new?item=${item.id}`}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-semibold text-foreground hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Schedule
                    </Link>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
