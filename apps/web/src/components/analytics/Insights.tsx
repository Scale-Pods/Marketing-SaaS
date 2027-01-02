"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Clock, Quote, Sparkles, Users } from "lucide-react";
import { ESTIMATED_CREDITS, INSIGHTS_DAYS, INSIGHTS_MIN_POSTS, INSIGHT_SCORES, bestPostingTimes, type InsightsContent, creditsText } from "@growth-os/shared";
import { generateInsightsAction } from "@/app/(app)/analytics/actions";
import { JobProgress } from "@/components/JobProgress";
import { useCan } from "@/components/Permissions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { useJob } from "@/lib/use-job";

export interface InsightsData {
  /** Results of the last 90 days, whatever dates the page is showing. */
  recent: { platform: string; publishedAt: string; engagement: number }[];
  latest: { content: InsightsContent; analyzed: number; at: string } | null;
  /** Advice being written now, or the last try if it failed. */
  job: { id: string; status: string; error: string | null } | null;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hour = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;

/** Worked out from the numbers, in the reader's own time. No AI, no credits. */
export function BestTimes({ recent, channelName }: { recent: InsightsData["recent"]; channelName: (c: string) => string }) {
  // The reader's own day and hour are only known in the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const times = mounted ? bestPostingTimes(recent, (iso) => ({ day: new Date(iso).getDay(), hour: new Date(iso).getHours() })) : [];
  return (
    <Card className="h-fit space-y-4 p-5 lg:col-span-5">
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 text-primary" />
        <h2 className="text-base font-semibold text-foreground">Best time to post</h2>
      </div>
      {times.length === 0 ? (
        <EmptyState icon={<Clock className="h-5 w-5" />} title="Not enough posts yet" hint={`A channel needs at least 5 posts with results in the last ${INSIGHTS_DAYS} days, two of them around the same time.`} className="p-6" />
      ) : (
        <>
          <ul className="space-y-2">
            {times.map((t) => (
              <li key={t.platform} className="panel flex items-center justify-between gap-3 !px-4 !py-3">
                <span className="text-sm font-semibold text-foreground">{channelName(t.platform)}</span>
                <span className="text-right text-sm text-foreground">
                  {DAYS[t.day]}, {hour(t.fromHour)} to {hour(t.fromHour + 3)}
                  <span className="block text-xs text-muted-foreground">{t.posts} posts, {t.average.toLocaleString("en-US")} engagement on average</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">From your last {INSIGHTS_DAYS} days, in your local time. A guide, not a promise.</p>
        </>
      )}
    </Card>
  );
}

export function AiInsights({ brandId, data }: { brandId: string; data: InsightsData }) {
  const router = useRouter();
  const { notify } = useToast();
  const can = useCan("analytics", "edit");
  const [isPending, startTransition] = useTransition();
  const [started, setStarted] = useState<string | null>(null);
  const jobId = started ?? data.job?.id ?? null;
  const { job } = useJob(jobId);
  const status = job?.status ?? (started ? "queued" : data.job?.status);
  const working = status === "queued" || status === "running";
  const failed = status === "failed" ? (job?.error_message ?? data.job?.error ?? "The advice could not be written.") : null;
  const enough = data.recent.length >= INSIGHTS_MIN_POSTS;
  const cost = ESTIMATED_CREDITS["analytics.insights"] ?? 1;

  useEffect(() => {
    if (job?.status === "done" || job?.status === "failed") router.refresh();
  }, [job?.status, router]);

  const generate = () =>
    startTransition(async () => {
      const res = await generateInsightsAction({ brandId });
      if (!res.ok) return notify(res.error.message, "error");
      setStarted(res.data.jobId);
    });

  const latest = data.latest;
  const scores = latest ? (Object.entries(INSIGHT_SCORES) as [keyof typeof INSIGHT_SCORES, string][]).filter(([key]) => latest.content.scores[key] !== undefined) : [];

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Sparkles className="h-4 w-4 text-primary" />
            AI insights
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground" suppressHydrationWarning>
            {latest ? `From ${latest.analyzed} posts, written ${formatDistanceToNow(new Date(latest.at), { addSuffix: true })}.` : "What is working in your posts, and what to change."}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button type="button" variant={latest ? "ghost" : "primary"} loading={isPending} disabled={!enough || working || !can.allowed} title={can.reason ?? undefined} onClick={generate} className="min-h-[40px] text-xs">
            <Sparkles className="mr-1.5 h-4 w-4" />
            {latest ? "Write new advice" : "Get advice"}
          </Button>
          <span className="text-[11px] text-muted-foreground">About {creditsText(cost)}</span>
        </div>
      </div>

      {working && jobId && <JobProgress jobId={jobId} label="Writing advice" />}
      {failed && !working && <p role="alert" className="text-sm text-destructive">{failed}</p>}
      {!enough && (
        <p className="panel !px-4 !py-3 text-xs text-muted-foreground">
          Advice needs at least {INSIGHTS_MIN_POSTS} posts with results from the last {INSIGHTS_DAYS} days. There are {data.recent.length} so far.
        </p>
      )}

      {latest && (
        <>
          <p className="panel !px-4 !py-3 text-sm leading-relaxed text-foreground">{latest.content.summary}</p>
          <div className="grid gap-4 md:grid-cols-3">
            {latest.content.hooks.length > 0 && (
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><Quote className="h-3.5 w-3.5 text-primary" />Openings that work</h3>
                <ul className="space-y-2 text-sm text-muted-foreground">
                  {latest.content.hooks.map((hook, i) => <li key={i} className="border-l-2 border-[var(--accent-green)] pl-2.5">{hook}</li>)}
                </ul>
              </section>
            )}
            {scores.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-foreground">The AI&apos;s scores</h3>
                {scores.map(([key, name]) => {
                  const value = latest.content.scores[key]!;
                  return (
                    <div key={key}>
                      <p className="mb-1 flex justify-between text-xs text-muted-foreground"><span>{name}</span><span className="tabular-nums text-foreground">{value}/10</span></p>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--fill-tertiary)]">
                        <div className="h-full rounded-full" style={{ width: `${value * 10}%`, background: value >= 7 ? "var(--accent-green)" : value >= 4 ? "var(--accent-blue)" : "var(--accent-orange)" }} />
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
            {latest.content.audience.length > 0 && (
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><Users className="h-3.5 w-3.5 text-primary" />What readers respond to</h3>
                <dl className="space-y-2">
                  {latest.content.audience.map((a, i) => (
                    <div key={i}>
                      <dt className="text-xs font-semibold text-foreground">{a.label}</dt>
                      <dd className="text-sm text-muted-foreground">{a.text}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">Written by AI from your own posts. Check it against the numbers before you act on it.</p>
        </>
      )}
    </Card>
  );
}
