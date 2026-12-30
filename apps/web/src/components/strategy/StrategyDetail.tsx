"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, CheckCircle2, RefreshCw, Sparkles, Wand2 } from "lucide-react";
import { ESTIMATED_CREDITS, plannedPostHref, studioFor, type PlanProgress } from "@growth-os/shared";
import type { Strategy, StrategySectionKey } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { useToast } from "@/components/ui/Toast";
import { NextUp } from "@/components/journey/NextUp";
import { useCan } from "@/components/Permissions";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { approveStrategyAction, regenerateStrategySectionAction } from "@/app/research/actions";
import { CalendarPanel } from "./CalendarPanel";
import { PlatformCards, SectionContent } from "./SectionContent";
import { STATUS_META, TABS, localCalendarDate, type TabKey } from "./strategy-meta";

interface Props {
  strategy: Strategy;
  /** How many of its posts are made, for the plan in use. */
  progress: PlanProgress | null;
  /** The bar at the top already leads to the next post of this plan, so it is not offered twice. */
  guided: boolean;
  /** The brand's content pillars and the share each should get. */
  pillars: { name: string; target: number }[];
}

/** How the planned posts split across the brand's pillars, next to the split the brand asked for. */
function PillarBalance({ strategy, pillars }: Pick<Props, "strategy" | "pillars">) {
  const planned = strategy.content_calendar ?? [];
  if (pillars.length === 0 || planned.length === 0) return null;
  const share = (name: string) => Math.round((planned.filter((p) => (p.pillar ?? "").trim().toLowerCase() === name.trim().toLowerCase()).length / planned.length) * 100);
  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-foreground">Pillar balance</h3>
        <span className="text-xs text-muted-foreground">Your target against the {planned.length} posts in this plan</span>
      </div>
      {pillars.map((p) => (
        <div key={p.name} className="grid grid-cols-[minmax(90px,160px)_1fr] items-center gap-3 text-xs">
          <span className="truncate font-medium text-foreground">{p.name}</span>
          <div className="space-y-1">
            {[
              { label: "Target", value: p.target, color: "var(--accent-green)" },
              { label: "Plan", value: share(p.name), color: "var(--accent-blue)" },
            ].map((b) => (
              <div key={b.label} className="flex items-center gap-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-fill-tertiary">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, b.value)}%`, background: b.color }} />
                </div>
                <span className="w-20 shrink-0 text-muted-foreground">
                  {b.label} {b.value}%
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Card>
  );
}

export function StrategyDetail({ strategy, progress, guided, pillars }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [tab, setTab] = useState<TabKey>("campaign_planning");
  const [openItem, setOpenItem] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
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
  const items = strategy.content_calendar ?? [];
  const busy = isPending || Boolean(regen && !finished);
  const current = openItem === null ? null : (items[openItem] ?? null);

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

  const carousel = useCan("carousel_studio");
  const video = useCan("video_studio");
  const canOpen = (screen: string) => (screen === "carousel_studio" ? carousel : screen === "video_studio" ? video : { allowed: true }).allowed;
  const createPost = (index: number) => router.push(plannedPostHref(strategy.id, index, items[index]?.content_type, canOpen));
  const regenButton = (section: StrategySectionKey | "content_calendar", label: string) => (
    <Button variant="ghost" onClick={() => regenerate(section, label)} disabled={busy} className="min-h-[36px]">
      <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Regenerate ({ESTIMATED_CREDITS["strategy.regenerate_section"]} credits)
    </Button>
  );
  const activeTab = TABS.find((t) => t.key === tab)!;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/strategy" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
          <ArrowLeft className="h-3.5 w-3.5" /> All strategies
        </Link>
        <div className="flex flex-wrap gap-2">
          {ready && items.length > 0 && (
            <Button variant="ghost" onClick={() => (items.length === 1 ? createPost(0) : setPicking(true))} className="min-h-[40px]">
              <Wand2 className="mr-1.5 h-4 w-4" /> Create post
            </Button>
          )}
          {strategy.status === "completed" && (
            <Button onClick={approve} loading={isPending} className="min-h-[40px]">
              <CheckCircle2 className="mr-1.5 h-4 w-4" /> Approve
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_META[strategy.status].tone}>{STATUS_META[strategy.status].label}</Badge>
          <Badge tone="blue">{strategy.scope}</Badge>
          {progress && progress.planned > 0 && (
            <Badge tone="grey">
              {progress.made} of {progress.planned} posts made
            </Badge>
          )}
          {strategy.platform && <Badge tone="green">{strategy.platform}</Badge>}
          {strategy.content_type && <Badge tone="grey">{strategy.content_type}</Badge>}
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

      {strategy.status === "approved" && progress && progress.planned > 0 && !guided && (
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
          <PillarBalance strategy={strategy} pillars={pillars} />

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
            {tab === "content_calendar" ? <CalendarPanel items={items} onSelect={setOpenItem} /> : <SectionContent section={tab} value={strategy.sections?.[tab]} />}
          </Card>
        </>
      )}

      <Modal open={current !== null} onClose={() => setOpenItem(null)} title={current?.title ?? ""} size="md">
        {current && openItem !== null && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <PlatformBadge platform={current.platform.toLowerCase()} />
              <Badge tone="grey">{current.content_type}</Badge>
              {current.scheduled_date && <span className="text-xs text-muted-foreground">{current.scheduled_date}</span>}
            </div>
            {current.pillar && <p className="text-sm text-muted-foreground">Pillar: {current.pillar}</p>}
            {current.hook && <p className="text-sm text-foreground">{current.hook}</p>}
            <div className="flex justify-end">
              <Button onClick={() => createPost(openItem)}>
                <Wand2 className="mr-1.5 h-4 w-4" /> Create post
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={picking} onClose={() => setPicking(false)} title="Create post" size="lg">
        <p className="mb-3 text-xs text-muted-foreground">Pick a planned post. It opens, filled in, in the studio that makes it.</p>
        <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {items.map((it, i) => (
            <button key={i} type="button" onClick={() => createPost(i)} className="panel flex w-full items-center gap-3 !p-3 text-left hover:opacity-90">
              <PlatformBadge platform={it.platform.toLowerCase()} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{it.title}</span>
                {it.hook && <span className="block truncate text-xs text-muted-foreground">{it.hook}</span>}
              </span>
              <span className="shrink-0 text-right text-xs text-muted-foreground">
                <span className="block capitalize">{studioFor(it.content_type)}</span>
                {it.scheduled_date}
              </span>
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}
