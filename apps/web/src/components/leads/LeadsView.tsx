"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import {
  AlertTriangle,
  Download,
  Inbox,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type { Brand, ScheduledPost } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { exportLeads, retryLead, syncComments } from "./pending-actions";

export interface LeadItem {
  id: string;
  brandId: string;
  postId: string;
  postTitle: string;
  username: string;
  comment: string;
  matchedKeyword: string;
  dmStatus: "sent" | "failed" | "pending" | "expired";
  createdAt: string;
}

interface LeadsViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  publishedPosts: ScheduledPost[];
  leads?: LeadItem[];
  reconnectBrandIds?: string[];
}

const STATUS_TONE: Record<LeadItem["dmStatus"], BadgeTone> = {
  sent: "green",
  failed: "orange",
  pending: "blue",
  expired: "grey",
};

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function LeadsView({
  brands,
  defaultBrandId,
  publishedPosts,
  leads = [],
  reconnectBrandIds = [],
}: LeadsViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [postFilter, setPostFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const brandPosts = useMemo(
    () => publishedPosts.filter((p) => p.brand_id === selectedBrandId),
    [publishedPosts, selectedBrandId],
  );

  const filtered = useMemo(() => {
    return leads.filter((l) => {
      if (l.brandId !== selectedBrandId) return false;
      if (postFilter !== "all" && l.postId !== postFilter) return false;
      if (statusFilter !== "all" && l.dmStatus !== statusFilter) return false;
      return true;
    });
  }, [leads, selectedBrandId, postFilter, statusFilter]);

  const needsReconnect = reconnectBrandIds.includes(selectedBrandId);
  const failedLeads = filtered.filter((l) => l.dmStatus === "failed");

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Inbox className="h-5 w-5" />}
        title="Create a brand first"
        hint="Leads captured from comment automations belong to a brand."
      />
    );
  }

  function handleSync() {
    startTransition(async () => {
      const res = await syncComments(selectedBrandId);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Comments synced", "success");
    });
  }

  function handleExport() {
    startTransition(async () => {
      const res = await exportLeads(selectedBrandId);
      if (!res.ok) notify(res.error.message, "error");
      else notify("CSV exported", "success");
    });
  }

  function handleRetry(leadId: string) {
    startTransition(async () => {
      const res = await retryLead(leadId);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Retry queued", "success");
    });
  }

  return (
    <div className="space-y-6">
      {needsReconnect && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            <span>This channel needs reconnecting before comments can sync or DMs can send.</span>
          </div>
          <Link href="/settings/channels" className="font-semibold underline">
            Reconnect channel
          </Link>
        </div>
      )}

      <Card className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-end sm:p-5">
        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="leads-brand" className="text-xs font-semibold text-foreground">
              Brand
            </label>
            <select
              id="leads-brand"
              value={selectedBrandId}
              onChange={(e) => {
                setSelectedBrandId(e.target.value);
                setPostFilter("all");
              }}
              className={INPUT_CLASS}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="leads-post" className="text-xs font-semibold text-foreground">
              Post
            </label>
            <select
              id="leads-post"
              value={postFilter}
              onChange={(e) => setPostFilter(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="all">All posts</option>
              {brandPosts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.caption.slice(0, 45) || p.id}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="leads-status" className="text-xs font-semibold text-foreground">
              DM status
            </label>
            <select
              id="leads-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="all">All statuses</option>
              <option value="sent">Sent</option>
              <option value="failed">Failed</option>
              <option value="pending">Pending</option>
              <option value="expired">Expired</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="ghost"
            loading={isPending}
            onClick={handleSync}
            className="min-h-[40px]"
          >
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Sync comments now
          </Button>
          {failedLeads.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              disabled={isPending}
              onClick={() => handleRetry(failedLeads[0]!.id)}
              className="min-h-[40px]"
            >
              <RotateCcw className="mr-1.5 h-4 w-4" />
              Retry failed
            </Button>
          )}
          <Button
            type="button"
            onClick={handleExport}
            disabled={isPending}
            className="min-h-[40px]"
          >
            <Download className="mr-1.5 h-4 w-4" />
            Export CSV
          </Button>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title="No leads captured yet"
          hint="Set up a comment automation rule and sync comments to capture leads here."
          action={
            <Link
              href="/automations"
              className="inline-flex min-h-[40px] items-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-ctaText hover:opacity-90"
            >
              Set up automations
            </Link>
          }
        />
      ) : (
        <Card className="space-y-2 p-4 sm:p-5">
          {filtered.map((lead) => (
            <div
              key={lead.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-glass-border bg-panel/50 px-4 py-3 text-xs sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    @{lead.username}
                  </span>
                  <Badge tone={STATUS_TONE[lead.dmStatus]} className="capitalize">
                    {lead.dmStatus}
                  </Badge>
                  <Badge tone="grey">{lead.matchedKeyword}</Badge>
                </div>
                <p className="text-muted-foreground">&ldquo;{lead.comment}&rdquo;</p>
                <p className="text-[11px] text-muted-foreground">
                  {lead.postTitle} ·{" "}
                  {formatDistanceToNow(new Date(lead.createdAt), { addSuffix: true })}
                </p>
              </div>

              {lead.dmStatus === "failed" && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isPending}
                  onClick={() => handleRetry(lead.id)}
                  className="min-h-[36px] flex-shrink-0"
                >
                  <RotateCcw className="mr-1 h-3.5 w-3.5" />
                  Retry
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
