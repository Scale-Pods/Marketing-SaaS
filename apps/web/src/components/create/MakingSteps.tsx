"use client";

import { useEffect, useState } from "react";
import { Check, Circle, Square } from "lucide-react";
import { clsx } from "clsx";
import { aboutTime, jobPercent, progressText, secondsLeft, stepOf, type JobProgressReport, type MakingStep } from "@growth-os/shared";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { createClient } from "@/lib/supabase/client";

const LOOK_AGAIN_MS = 2_000;

interface Running {
  kind: string;
  status: string;
  progress: JobProgressReport | null;
  startedAt: string | null;
}

/** The job that is running, looked at every two seconds. */
function useRunning(jobId: string | null): Running | null {
  const [job, setJob] = useState<(Running & { id: string }) | null>(null);
  useEffect(() => {
    if (!jobId) return;
    const supabase = createClient();
    let stopped = false;
    async function look() {
      const { data } = await supabase.from("jobs").select("kind, status, progress, started_at").eq("id", jobId!).maybeSingle();
      // could not be read just now: the next look finds it
      if (!stopped && data) setJob({ id: jobId!, kind: data.kind, status: data.status, progress: data.progress as JobProgressReport | null, startedAt: data.started_at });
    }
    void look();
    const timer = setInterval(() => void look(), LOOK_AGAIN_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [jobId]);
  return job && job.id === jobId ? job : null;
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

interface MakingStepsProps {
  title: string;
  steps: MakingStep[];
  jobId: string | null;
  onStop?: () => void;
  stopping?: boolean;
  /** A part that reports nothing while it runs (one filmed scene): since when, and how long it usually takes. */
  part?: { startedAt: string; seconds: number };
}

/** What is being made, as it happens: the steps done, the one under way with how far it is, and the ones to come. */
export function MakingSteps({ title, steps, jobId, onStop, stopping, part }: MakingStepsProps) {
  const job = useRunning(jobId);
  const now = useNow();
  // Between two jobs there is nothing to read for a moment: the last step known is kept on the screen.
  const [at, setAt] = useState(0);
  const current = job ? steps.findIndex((s) => s.id === stepOf(job.kind, job.progress?.stage)) : -1;
  useEffect(() => {
    if (current >= 0) setAt(current);
  }, [current]);

  const waiting = !job || job.status === "queued";
  const filming = part && job?.progress?.stage === "clips";
  const into = filming ? Math.min(0.95, Math.max(0, (now - new Date(part.startedAt).getTime()) / 1000 / part.seconds)) : undefined;
  const percent = job?.status === "done" ? 100 : jobPercent(job?.progress && into !== undefined ? { ...job.progress, part: into } : job?.progress);
  const elapsed = job?.startedAt ? Math.max(0, (now - new Date(job.startedAt).getTime()) / 1000) : 0;
  const step = steps[at];
  const left = (step ? secondsLeft(elapsed, percent, step.seconds) : 0) + steps.slice(at + 1).reduce((n, s) => n + s.seconds, 0);
  const detail = job ? progressText(job.kind, job.progress) : null;

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
            {waiting ? "Waiting for its turn…" : `Step ${at + 1} of ${steps.length} · ${left > 5 ? `${aboutTime(left)} left` : "almost done"}`}
          </p>
        </div>
        {onStop && (
          <Button type="button" variant="ghost" onClick={onStop} loading={stopping} className="min-h-[40px]">
            <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
          </Button>
        )}
      </div>

      <ol className="space-y-2">
        {steps.map((s, i) => {
          const done = i < at;
          const active = i === at;
          return (
            <li key={s.id} aria-current={active ? "step" : undefined} className={clsx("panel !p-3 text-xs", active && "ring-1 ring-primary/40", !done && !active && "opacity-60")}>
              <div className="flex items-center gap-2.5">
                {done ? <Check className="h-4 w-4 shrink-0 text-primary" /> : active ? <Spinner className="h-4 w-4 shrink-0 text-primary" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 text-foreground">{s.label}</span>
                <span className="shrink-0 text-muted-foreground">{done ? "Done" : active ? (waiting ? "Starting soon" : (detail ?? "Working…")) : aboutTime(s.seconds)}</span>
              </div>
              {active && percent > 0 && (
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-fill-tertiary" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={s.label}>
                  <div className="h-full rounded-full bg-gradient-to-r from-secondary to-primary transition-[width] duration-700" style={{ width: `${percent}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <p className="text-[11px] text-muted-foreground">You can leave this page: it carries on, and this chat is kept under “History”.</p>
    </Card>
  );
}
