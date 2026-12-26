"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, Download, Inbox, RefreshCw, RotateCcw } from "lucide-react";
import { leadsCsv } from "@growth-os/shared";
import type { Brand } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { useCan } from "@/components/Permissions";
import { retryFailedLeadsAction, retryLeadAction, syncCommentsAction } from "@/app/(app)/leads/actions";

export interface LeadItem {
  id: string;
  postId: string | null;
  postTitle: string;
  username: string;
  comment: string;
  /** Null when the comment matched no keyword: listed, with nothing to send. */
  matchedKeyword: string | null;
  dmStatus: "none" | "sent" | "failed" | "pending" | "expired";
  /** Why it failed, expired or is waiting. */
  reason: string | null;
  publicReplyFailed: boolean;
  canRetry: boolean;
  commentedAt: string;
}

interface LeadsViewProps {
  brands: Brand[];
  brandId: string | null;
  noAccess: boolean;
  leads: LeadItem[];
  truncated: boolean;
  needsReconnect: boolean;
  /** Channels connected through the pretend provider: the people are made up. */
  testData: boolean;
  /** A message or a sync is on its way. */
  updating: boolean;
  hasAutomation: boolean;
  syncProblems: string[];
  /** A "Sync comments now" that is running, or the last one if it failed. */
  readJob: { id: string; status: string; error: string | null } | null;
}

const STATUS_TONE: Record<LeadItem["dmStatus"], BadgeTone> = {
  none: "grey",
  sent: "green",
  failed: "orange",
  pending: "blue",
  expired: "grey",
};
const STATUS_LABEL: Record<LeadItem["dmStatus"], string> = { none: "No keyword", sent: "Sent", failed: "Failed", pending: "Pending", expired: "Expired" };

const INPUT_CLASS =
  "input w-full";
const POLL_MS = 5000;
// the worker looks once a minute, so wait a little over two
const MAX_POLLS = 30;

export function LeadsView({
  brands,
  brandId,
  noAccess,
  leads,
  truncated,
  needsReconnect,
  testData,
  updating,
  hasAutomation,
  syncProblems,
  readJob,
}: LeadsViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const edit = useCan("leads", "edit");
  const [isPending, startTransition] = useTransition();
  const [postFilter, setPostFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [confirmRetry, setConfirmRetry] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  const jobId = started ?? readJob?.id ?? null;
  const { job } = useJob(jobId);
  const reading = job ? job.status === "queued" || job.status === "running" : Boolean(started) || readJob?.status === "queued" || readJob?.status === "running";
  const readError = job?.status === "failed" ? job.error_message : !job && !started && readJob?.status === "failed" ? readJob.error : null;

  useEffect(() => {
    if (job?.status === "done") {
      const out = job.output_ref as { posts?: number; comments?: number } | null;
      if (started) notify(`Read ${out?.posts ?? 0} post${out?.posts === 1 ? "" : "s"} and found ${out?.comments ?? 0} comment${out?.comments === 1 ? "" : "s"}.`, "success");
      setStarted(null);
      router.refresh();
    } else if (job?.status === "failed") router.refresh();
  }, [job?.status]);

  useEffect(() => {
    if (!updating) return;
    let polls = 0;
    const timer = setInterval(() => {
      if (++polls >= MAX_POLLS) clearInterval(timer);
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [updating, router]);

  if (noAccess) {
    return (
      <EmptyState
        icon={<Inbox className="h-5 w-5" />}
        title="You do not have access to leads"
        hint="An admin can grant it in Team & access."
      />
    );
  }
  if (brands.length === 0 || !brandId) {
    return (
      <EmptyState icon={<Inbox className="h-5 w-5" />} title="Create a brand first" hint="Leads captured from comment automations belong to a brand." />
    );
  }

  const posts = [...new Map(leads.flatMap((l) => (l.postId ? [[l.postId, l.postTitle] as const] : []))).entries()];
  const filtered = leads.filter(
    (l) => (postFilter === "all" || l.postId === postFilter) && (statusFilter === "all" || l.dmStatus === statusFilter),
  );
  const retryable = leads.filter((l) => l.canRetry).length;

  function chooseBrand(id: string) {
    // The same switch as the one in the sidebar, so the whole app stays on one brand.
    document.cookie = `active_brand_id=${id}; path=/; max-age=31536000; SameSite=Lax`;
    window.location.reload();
  }

  function handleSync() {
    startTransition(async () => {
      const res = await syncCommentsAction({ brandId });
      if (!res.ok) notify(res.error.message, "error");
      else setStarted(res.data.jobId);
    });
  }

  function handleRetry(leadId: string) {
    startTransition(async () => {
      const res = await retryLeadAction({ leadId });
      if (!res.ok) notify(res.error.message, "error");
      else notify("The message will be sent again within a minute.", "success");
      router.refresh();
    });
  }

  function handleRetryAll() {
    startTransition(async () => {
      const res = await retryFailedLeadsAction({ brandId });
      setConfirmRetry(false);
      if (!res.ok) notify(res.error.message, "error");
      else notify(`${res.data.queued} message${res.data.queued === 1 ? "" : "s"} will be sent again.`, "success");
      router.refresh();
    });
  }

  function handleExport() {
    const csv = leadsCsv(
      filtered.map((l) => ({
        username: l.username,
        comment: l.comment,
        post: l.postTitle,
        keyword: l.matchedKeyword ?? "",
        status: STATUS_LABEL[l.dmStatus],
        reason: l.reason ?? "",
        commentedAt: l.commentedAt,
      })),
    );
    // the mark at the start makes spreadsheets read the file as UTF-8
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {testData && (
        <p className="panel !px-4 !py-3 text-xs text-muted-foreground">
          This is a test channel: these people are made up and no real message is sent to anyone.
        </p>
      )}

      {needsReconnect && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 panel !bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            <span>Instagram needs reconnecting before comments can sync or messages can send.</span>
          </div>
          <Link href="/settings/channels" className="font-semibold underline">
            Reconnect channel
          </Link>
        </div>
      )}

      {syncProblems.map((problem) => (
        <p key={problem} role="alert" className="panel !bg-destructive/10 px-4 py-3 text-xs text-destructive">
          Last comment sync failed: {problem}
        </p>
      ))}

      <Card className="flex flex-col justify-between gap-4 p-4 sm:p-5 xl:flex-row xl:items-end">
        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="leads-brand" className="text-xs font-semibold text-foreground">
              Brand
            </label>
            <select id="leads-brand" value={brandId} onChange={(e) => chooseBrand(e.target.value)} className={INPUT_CLASS}>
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
            <select id="leads-post" value={postFilter} onChange={(e) => setPostFilter(e.target.value)} className={INPUT_CLASS}>
              <option value="all">All posts</option>
              {posts.map(([id, title]) => (
                <option key={id} value={id}>
                  {title.slice(0, 45)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="leads-status" className="text-xs font-semibold text-foreground">
              Message status
            </label>
            <select id="leads-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={INPUT_CLASS}>
              <option value="all">All statuses</option>
              <option value="none">No keyword</option>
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
            disabled={!edit.allowed || reading}
            title={edit.reason ?? undefined}
            onClick={handleSync}
            className="min-h-[40px]"
          >
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Sync comments now
          </Button>
          {retryable > 0 && (
            <Button
              type="button"
              variant="ghost"
              disabled={isPending || !edit.allowed}
              title={edit.reason ?? undefined}
              onClick={() => setConfirmRetry(true)}
              className="min-h-[40px]"
            >
              <RotateCcw className="mr-1.5 h-4 w-4" />
              Retry failed ({retryable})
            </Button>
          )}
          <Button type="button" onClick={handleExport} disabled={filtered.length === 0} className="min-h-[40px]">
            <Download className="mr-1.5 h-4 w-4" />
            Export CSV
          </Button>
        </div>
      </Card>

      {reading && jobId && <JobProgress jobId={jobId} label="Reading comments" />}
      {readError && !reading && (
        <p role="alert" className="panel !bg-destructive/10 px-4 py-3 text-xs text-destructive">
          Comments could not be read: {readError}
        </p>
      )}

      {truncated && <p className="text-xs text-muted-foreground">Showing the newest 1,000 leads.</p>}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-5 w-5" />}
          title={leads.length === 0 ? "No leads captured yet" : "No leads match these filters"}
          hint={
            leads.length > 0
              ? "Change the post or status filter."
              : hasAutomation
                ? "Press Sync comments now to list everyone who commented on your posts from the last 30 days."
                : "Press Sync comments now to list everyone who commented. Set up an automation to send them a message."
          }
          action={
            leads.length === 0 ? (
              <Link
                href="/automations"
                className="inline-flex min-h-[40px] items-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-ctaText hover:opacity-90"
              >
                {hasAutomation ? "View automations" : "Set up automations"}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <Card className="space-y-2 p-4 sm:p-5">
          {filtered.map((lead) => (
            <div
              key={lead.id}
              className="panel flex flex-col justify-between gap-3 !px-4 !py-3 text-xs sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">@{lead.username}</span>
                  <Badge tone={STATUS_TONE[lead.dmStatus]}>{STATUS_LABEL[lead.dmStatus]}</Badge>
                  {lead.matchedKeyword && <Badge tone="grey">{lead.matchedKeyword}</Badge>}
                </div>
                <p className="break-words text-muted-foreground">&ldquo;{lead.comment}&rdquo;</p>
                {lead.reason && <p className={lead.dmStatus === "failed" ? "text-destructive" : "text-muted-foreground"}>{lead.reason}</p>}
                {lead.publicReplyFailed && <p className="text-destructive">The public reply could not be posted.</p>}
                {/* "2 minutes ago" can move on between the server render and the browser */}
                <p className="text-[11px] text-muted-foreground" suppressHydrationWarning>
                  {lead.postTitle} · {formatDistanceToNow(new Date(lead.commentedAt), { addSuffix: true })}
                </p>
              </div>

              {lead.canRetry && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isPending || !edit.allowed}
                  title={edit.reason ?? undefined}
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

      <ConfirmDialog
        open={confirmRetry}
        title="Send the failed messages again?"
        message={`${retryable} failed message${retryable === 1 ? "" : "s"} from the last 7 days will be sent again. If one says it could not be confirmed, check the inbox first so nobody gets it twice.`}
        confirmLabel="Send again"
        busy={isPending}
        onConfirm={handleRetryAll}
        onCancel={() => setConfirmRetry(false)}
      />
    </div>
  );
}
