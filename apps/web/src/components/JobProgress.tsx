"use client";

import { AlertCircle, CheckCircle2, Clock } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { JOB_ETA_SECONDS, jobPercent, progressText, type JobProgressReport } from "@growth-os/shared";
import { PodLoader } from "@/components/ui/PodLoader";
import { useJob } from "@/lib/use-job";

function eta(kind: string, percent: number): string | null {
  const total = JOB_ETA_SECONDS[kind];
  if (!total) return null;
  const left = Math.max(0, Math.round(total * (1 - percent / 100)));
  if (left < 5) return "almost done";
  return left >= 90 ? `about ${Math.round(left / 60)} min left (estimate)` : `about ${left}s left (estimate)`;
}

interface JobProgressProps {
  jobId: string;
  /** What is being done; or, for work of several jobs, what each kind of job does. */
  label?: string | Record<string, string>;
  onRetry?: () => void;
}

/** Live progress for one job: label, percent, estimated time left, queued state, and a failed state with the reason. */
export function JobProgress({ jobId, label, onRetry }: JobProgressProps) {
  const { job, error } = useJob(jobId);

  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (!job) return <p className="text-xs text-muted-foreground">Loading status…</p>;

  // The last step a job reported stays behind when it is done.
  const report = job.progress as JobProgressReport | null;
  const percent = job.status === "done" ? 100 : jobPercent(report);
  const step = progressText(job.kind, report);

  return (
    <div className="rounded-xl border border-border/60 bg-card p-4" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {job.status === "done" && <CheckCircle2 className="h-4 w-4 text-primary" />}
        {job.status === "failed" && <AlertCircle className="h-4 w-4 text-destructive" />}
        {job.status === "running" && <Spinner className="h-4 w-4 text-primary" />}
        {job.status === "queued" && <Clock className="h-4 w-4 text-muted-foreground" />}
        <span>{(typeof label === "object" ? label[job.kind] : label) ?? job.kind}</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground capitalize">{job.status}</span>
      </div>

      {(job.status === "running" || job.status === "queued" || job.status === "done") && (
        <>
          {/* the logo rolls along at the head of the line */}
          <div className="mt-4 h-2 rounded-full bg-fill-tertiary" aria-hidden="true">
            <div className="relative h-full min-w-3 rounded-full bg-gradient-to-r from-secondary to-primary transition-[width] duration-500" style={{ width: `${percent}%` }}>
              {job.status !== "done" && (
                <span className="absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-background ring-1 ring-primary/30">
                  <PodLoader className="h-[18px] w-[18px]" />
                </span>
              )}
            </div>
          </div>
          <div className="mt-2 flex justify-between text-xs text-muted-foreground">
            <span>
              {job.status === "queued" ? "Waiting in line…" : job.status === "done" ? "Finished" : (step ?? "Working…")}
            </span>
            <span>{job.status === "running" ? eta(job.kind, percent) : job.status === "done" ? "100%" : null}</span>
          </div>
        </>
      )}

      {job.status === "failed" && (
        <div className="mt-3 space-y-2">
          <p className="text-sm text-destructive">{job.error_message ?? "This job failed."}</p>
          {onRetry && (
            <button onClick={onRetry} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-fill-tertiary">
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
