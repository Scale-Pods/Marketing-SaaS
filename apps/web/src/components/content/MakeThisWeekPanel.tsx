"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Calendar,
  Coins,
  ExternalLink,
  Layers,
  Sparkles,
} from "lucide-react";
import type { ModelInfo } from "@growth-os/ai";
import type { StudioJob } from "@growth-os/db";
import { STUDIO_STYLES } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { StudioLookPicker } from "@/components/studio/StudioLookPicker";
import {
  previewContentBatchAction,
  startContentBatchAction,
} from "@/app/content/actions";

interface BatchPreviewItem {
  calendarIndex: number;
  title: string;
  date: string | null;
  platform: string;
  postType: string;
  aspectRatio: string;
  credits: number;
}

interface BatchSkippedItem {
  calendarIndex: number;
  title: string;
  reason: string;
}

interface MakeThisWeekPanelProps {
  brandId: string;
  hasApprovedStrategy: boolean;
  models: ModelInfo[];
  defaultModel: string;
  batchJobs: StudioJob[];
  onBatchStarted: (batchId: string) => void;
}

function localCalendarDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function MakeThisWeekPanel({
  brandId,
  hasApprovedStrategy,
  models,
  defaultModel,
  batchJobs,
  onBatchStarted,
}: MakeThisWeekPanelProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [mode, setMode] = useState<"images" | "caption">("images");
  const [styleId, setStyleId] = useState<string>(
    STUDIO_STYLES[0]?.id ?? "editorial-photo",
  );
  const [model, setModel] = useState<string>(defaultModel);
  const [selectedIndexes, setSelectedIndexes] = useState<number[] | undefined>(
    undefined,
  );
  const [preview, setPreview] = useState<{
    items: BatchPreviewItem[];
    skipped: BatchSkippedItem[];
    totalCredits: number;
  } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedIndexes(undefined);
  }, [brandId]);

  useEffect(() => {
    if (!hasApprovedStrategy || !brandId) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    setPreviewError(null);
    void previewContentBatchAction({
      brandId,
      styleId,
      mode,
      model: mode === "images" ? model : undefined,
      indexes: selectedIndexes,
      today: localCalendarDate(),
    }).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setPreviewError(res.error.message);
        return;
      }
      setPreview({
        items: res.data.items,
        skipped: res.data.skipped,
        totalCredits: res.data.totalCredits,
      });
      if (selectedIndexes === undefined) {
        setSelectedIndexes(res.data.items.map((i) => i.calendarIndex));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [hasApprovedStrategy, brandId, styleId, mode, model, selectedIndexes]);

  if (!hasApprovedStrategy) {
    return (
      <Card className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Make this week
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Approve a strategy first so we can generate this week&apos;s posts from its calendar.
          </p>
        </div>
        <Link
          href="/strategy"
          className="inline-flex min-h-[40px] flex-shrink-0 items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-ctaText hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Go to Strategy &rarr;
        </Link>
      </Card>
    );
  }

  function toggleIndex(idx: number) {
    const current =
      selectedIndexes ?? preview?.items.map((i) => i.calendarIndex) ?? [];
    const next = current.includes(idx)
      ? current.filter((x) => x !== idx)
      : [...current, idx];
    setSelectedIndexes(next);
  }

  function handleStartBatch() {
    startTransition(async () => {
      const res = await startContentBatchAction({
        brandId,
        styleId,
        mode,
        model: mode === "images" ? model : undefined,
        indexes: selectedIndexes,
        today: localCalendarDate(),
      });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(
        `${res.data.queued} ${res.data.queued === 1 ? "post is" : "posts are"} being made. They appear here as each one is ready.`,
        "success",
      );
      onBatchStarted(res.data.batchId);
    });
  }

  const stoppedJobs = batchJobs.filter(
    (j) => j.status === "failed" || Boolean(j.error_message),
  );

  return (
    <Card className="space-y-6 bg-gradient-to-br from-card via-card to-primary/5 p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/50 pb-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary shadow-inner">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              Make this week
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">
              Batch-create posts from your approved strategy calendar.
            </p>
          </div>
        </div>

        <div
          className="inline-flex rounded-xl border border-border bg-background p-1"
          role="group"
          aria-label="Batch mode"
        >
          <button
            type="button"
            aria-pressed={mode === "images"}
            onClick={() => setMode("images")}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              mode === "images"
                ? "bg-primary text-ctaText"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Pictures &amp; captions
          </button>
          <button
            type="button"
            aria-pressed={mode === "caption"}
            onClick={() => setMode("caption")}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              mode === "caption"
                ? "bg-primary text-ctaText"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Captions only
          </button>
        </div>
      </div>

      {mode === "images" && (
        <div className="space-y-1.5 sm:max-w-sm">
          <label
            htmlFor="batch-model"
            className="text-xs font-semibold text-foreground"
          >
            Image model
          </label>
          <select
            id="batch-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-2">
        <span className="block text-xs font-semibold text-foreground">Look</span>
        <StudioLookPicker value={styleId} onChange={(s) => setStyleId(s.id)} />
      </div>

      {previewError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{previewError}</span>
        </div>
      )}

      {preview && (
        <div className="space-y-4 border-t border-border/60 pt-4">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Posts to make ({preview.items.length})
            </h3>
            {preview.items.length === 0 ? (
              <p className="rounded-xl border border-border/60 bg-fill-tertiary px-3 py-2.5 text-xs text-muted-foreground">
                No calendar posts selected for this week.
              </p>
            ) : (
              <div className="space-y-2">
                {preview.items.map((item) => {
                  const checked =
                    selectedIndexes === undefined ||
                    selectedIndexes.includes(item.calendarIndex);
                  return (
                    <label
                      key={item.calendarIndex}
                      className={`flex min-h-[48px] cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs ${
                        checked
                          ? "border-primary bg-primary/10"
                          : "border-border bg-background"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleIndex(item.calendarIndex)}
                          className="h-4 w-4 accent-primary"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-foreground">
                            {item.title}
                          </p>
                          <p className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              {item.date ?? "Unscheduled"}
                            </span>
                            <span className="capitalize">{item.platform}</span>
                            <span className="inline-flex items-center gap-1 capitalize">
                              <Layers className="h-3 w-3" />
                              {item.postType}
                            </span>
                          </p>
                        </div>
                      </div>

                      <Badge tone="grey">{item.credits} credits</Badge>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {preview.skipped.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Skipped ({preview.skipped.length})
              </h3>
              <div className="space-y-1.5">
                {preview.skipped.map((sk) => (
                  <div
                    key={sk.calendarIndex}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-fill-tertiary px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-foreground">{sk.title}</span>
                    <span className="text-muted-foreground">{sk.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">
              <Coins className="h-3.5 w-3.5" />
              Total: {preview.totalCredits} credits
            </span>

            <Button
              type="button"
              onClick={handleStartBatch}
              loading={isPending}
              disabled={preview.items.length === 0}
              className="min-h-[40px]"
            >
              <Sparkles className="mr-1.5 h-4 w-4" />
              Make this week
            </Button>
          </div>
        </div>
      )}

      {stoppedJobs.length > 0 && (
        <div className="space-y-2 border-t border-border/60 pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-destructive">
            Posts that stopped ({stoppedJobs.length})
          </h3>
          <div className="space-y-2">
            {stoppedJobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{job.topic}</p>
                  <p className="mt-0.5 text-destructive">
                    {job.error_message ?? "This post stopped before finishing."}
                  </p>
                </div>
                <Link
                  href={`/studio?job=${job.id}`}
                  className="inline-flex min-h-[36px] flex-shrink-0 items-center gap-1 font-semibold text-primary hover:underline"
                >
                  Open in AI Studio
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
