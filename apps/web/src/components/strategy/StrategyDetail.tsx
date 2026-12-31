"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, CheckCircle2, RefreshCw, Sparkles } from "lucide-react";
import { aiModelName, creditsText, strategyMarkdown, type GoalResults, type PlanProgress } from "@growth-os/shared";
import type { Strategy, StrategySectionKey } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { NextUp } from "@/components/journey/NextUp";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { approveStrategyAction, regenerateStrategySectionAction } from "@/app/research/actions";
import type { PlanRunOffer } from "@/lib/plan-run";
import { MakePosts, type PlanRunView } from "./MakePosts";
import { PlanPosts, type PlanPostCard } from "./PlanPosts";
import { PlatformCards, SectionContent } from "./SectionContent";
import { StrategyDocument } from "./StrategyDocument";
import { StrategyOverview } from "./StrategyOverview";
import { STATUS_META, TABS, localCalendarDate, type TabKey } from "./strategy-meta";

interface Props {
  strategy: Strategy;
  /** Its posts, each with where it stands. */
  posts: PlanPostCard[];
  /** YYYY-MM-DD. */
  today: string;
  progress: PlanProgress;
  /** What writing one part again costs with the AI that wrote it. Null while that AI is switched off. */
  credits: { section: number | null; calendar: number | null };
  /** The bar at the top already leads to the next post of this plan, so it is not offered twice. */
  guided: boolean;
  /** Whether this person may approve it; where two people are asked for, the maker may not. */
  canApprove: boolean;
  canSchedule: boolean;
  /** What one click would make now. Null when this person may not, or the plan is not at that point. */
  offer: PlanRunOffer | null;
  /** The posts being made by themselves, once that was started. */
  run: PlanRunView | null;
  /** The brand's content pillars and the share each should get. */
  pillars: { name: string; target: number }[];
  /** What the published posts of this plan have reached. Null when there is nothing to show yet. */
  results: GoalResults | null;
  brandName: string;
}

const VIEWS = [
  { key: "overview", label: "Overview" },
  { key: "details", label: "Details" },
  { key: "document", label: "Document" },
] as const;

export function StrategyDetail({ strategy, posts, today, progress, credits, guided, canApprove, canSchedule, offer, run, pillars, results, brandName }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [tab, setTab] = useState<TabKey>("goal_plan");
  const [view, setView] = useState<(typeof VIEWS)[number]["key"]>("overview");
  const [regen, setRegen] = useState<{ jobId: string; label: string } | null>(null);

  const jobId = regen?.jobId ?? (strategy.status === "processing" ? strategy.job_id : null);
  const { finished } = useJob(jobId);
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (jobId && finished && refreshedFor.current !== jobId) {
      refreshedFor.current = jobId;
      router.refresh();
    }
  }, [jobId, finished, router]);

  const ready = strategy.status === "completed" || strategy.status === "approved";
  const busy = isPending || Boolean(regen && !finished);

  function regenerate(section: StrategySectionKey | "content_calendar", label: string) {
    startTransition(async () => {
      const res = await regenerateStrategySectionAction({ strategyId: strategy.id, section, today: localCalendarDate() });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setRegen({ jobId: res.data.jobId, label });
      notify(`Regenerating ${label}…`, "success");
    });
  }

  function approve() {
    startTransition(async () => {
      const res = await approveStrategyAction({ strategyId: strategy.id });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Strategy approved", "success");
        router.refresh();
      }
    });
  }

  const regenButton = (section: StrategySectionKey | "content_calendar", label: string, verb = "Regenerate") => {
    const price = section === "content_calendar" ? credits.calendar : credits.section;
    return (
      <Button variant="ghost" onClick={() => regenerate(section, label)} disabled={busy || price === null} title={price === null ? "The AI that wrote this plan is switched off right now." : undefined} className="min-h-[36px]">
        <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> {verb}{price === null ? "" : ` (about ${creditsText(price)})`}
      </Button>
    );
  };

  const activeTab = TABS.find((t) => t.key === tab)!;
  const source = { scope: strategy.scope, sections: strategy.sections, calendar: posts, summary: strategy.ai_summary };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/strategy" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
          <ArrowLeft className="h-3.5 w-3.5" /> All strategies
        </Link>
        <div className="flex flex-wrap gap-2">
          {strategy.status === "completed" && !canApprove && <p className="text-xs text-muted-foreground">Waiting for another owner or admin to approve it.</p>}
          {strategy.status === "completed" && canApprove && (
            <Button variant={offer?.picks.length ? "ghost" : "primary"} onClick={approve} loading={isPending} className="min-h-[40px]">
              <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_META[strategy.status].tone}>{STATUS_META[strategy.status].label}</Badge>
          <Badge tone="blue">{strategy.scope}</Badge>
          {progress.planned > 0 && (
            <Badge tone="grey">
              {progress.made} of {progress.planned} posts made
            </Badge>
          )}
          {strategy.platform && <Badge tone="green">{strategy.platform}</Badge>}
          {strategy.content_type && <Badge tone="grey">{strategy.content_type}</Badge>}
          {aiModelName(strategy.ai_model) && <span className="text-xs text-muted-foreground">Written by {aiModelName(strategy.ai_model)}</span>}
          {(strategy.source_signals_snapshot ?? []).map((s) => (
            <span key={s.id} className="badge !normal-case">
              <Sparkles className="h-3 w-3" /> {s.source}: {s.topic.slice(0, 60)}
            </span>
          ))}
        </div>
        {strategy.ai_summary && <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{strategy.ai_summary}</p>}
      </div>

      {jobId && !finished && <JobProgress jobId={jobId} label={regen ? `Regenerating ${regen.label}` : "Building your strategy"} />}

      {strategy.status === "failed" && (
        <div role="alert" className="panel flex items-start gap-2.5 !bg-destructive/10 p-4 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{strategy.error_detail ?? "This strategy could not be generated."}</span>
        </div>
      )}

      {(offer || run) && ready && <MakePosts strategyId={strategy.id} approved={strategy.status === "approved"} offer={offer} run={run} today={today} />}

      {strategy.status === "approved" && progress.planned > 0 && !guided && !offer?.picks.length && !(run && (run.status !== "done" || run.posts.some((p) => p.state === "failed"))) && (
        progress.next ? (
          <NextUp
            title={progress.made ? `${progress.made} of ${progress.planned} posts made` : "Plan approved. Next: make the posts"}
            text={`${progress.made ? "Next" : "First"} in the plan: ${progress.next.title}`}
            label={progress.made ? "Make the next post" : "Make the first post"}
            href={progress.next.href}
          />
        ) : progress.over ? (
          <NextUp title="This plan has finished" text="See what worked, then make the next one." label="See the results" href="/analytics" />
        ) : (
          <NextUp title={progress.made === progress.planned ? "Every post in this plan is made" : "Nothing left to make in this plan"} text="Check them, then choose when they go out." label="Open Creative Review" href="/review" />
        )
      )}

      {ready && (
        <>
          <div role="group" aria-label="How to look at this strategy" className="panel inline-flex gap-1 !rounded-full !p-1">
            {VIEWS.map((v) => (
              <button
                key={v.key}
                type="button"
                aria-pressed={view === v.key}
                onClick={() => setView(v.key)}
                className={`min-h-[36px] rounded-full px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${view === v.key ? "bg-primary text-ctaText" : "text-foreground hover:bg-fill-secondary"}`}
              >
                {v.label}
              </button>
            ))}
          </div>

          {view === "overview" && (
            <StrategyOverview
              source={source}
              pillars={pillars}
              results={results}
              addGoal={
                <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
                  <div>
                    <h3 className="font-semibold text-foreground">This plan has no goal yet</h3>
                    <p className="text-xs text-muted-foreground">It was made before goals were added. Add one to see what the plan is working towards.</p>
                  </div>
                  {regenButton("goal_plan", "the goal", "Add a goal")}
                </Card>
              }
            >
              <Card className="space-y-3 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-foreground">Posts in this plan</h3>
                    <p className="text-xs text-muted-foreground">Regenerating replaces only the posts nobody has started.</p>
                  </div>
                  {regenButton("content_calendar", "the planned posts")}
                </div>
                <PlanPosts posts={posts} today={today} canSchedule={canSchedule} />
              </Card>
            </StrategyOverview>
          )}

          {view === "document" && <StrategyDocument markdown={strategyMarkdown(source, `${brandName}: ${strategy.scope} plan`)} fileName={`strategy-${strategy.starts_on ?? strategy.created_at.slice(0, 10)}.md`} />}

          {view === "details" && (
            <>
          <Card className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-foreground">Platform strategy</h3>
              {regenButton("platform_strategy", "platform strategy")}
            </div>
            <PlatformCards value={strategy.sections?.platform_strategy} />
          </Card>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Strategy sections">
            {TABS.map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.key)}
                  className="min-h-[36px] rounded-full border px-3.5 py-1.5 text-xs font-semibold text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  style={{ borderColor: active ? t.color : "var(--border-subtle)", background: active ? `color-mix(in srgb, ${t.color} 22%, transparent)` : "transparent" }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <Card className="space-y-4 p-5" role="tabpanel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-foreground">{activeTab.label}</h3>
              {regenButton(tab, activeTab.label.toLowerCase())}
            </div>
            <SectionContent section={tab} value={strategy.sections?.[tab]} />
          </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
