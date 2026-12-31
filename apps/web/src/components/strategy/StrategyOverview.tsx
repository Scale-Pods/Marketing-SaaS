import { Fragment, type ReactNode } from "react";
import { ArrowRight, FlaskConical, Target } from "lucide-react";
import { clsx } from "clsx";
import { GOAL_METRICS, formatMix, goalProgress, pillarMix, planGoal, planLearned, planTimeline, platformRates, stageMix, type GoalResults, type MixRow, type StrategySource, type Timeline } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { planDay } from "@/lib/plan-day";
import { PlanLessons } from "./PlanLessons";

const BLUE = "var(--accent-blue)";
const GREEN = "var(--accent-green)";
const ORANGE = "var(--accent-orange)";
const STAGE_COLOR = { discover: BLUE, consider: ORANGE, act: GREEN } as const;
const posts = (n: number) => `${n} ${n === 1 ? "post" : "posts"}`;

function Picture({ title, hint, children, className }: { title: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <Card className={clsx("space-y-3 p-5", className)}>
      <div>
        <h3 className="font-semibold text-foreground">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </Card>
  );
}

/** Goal, people, themes, channels, action: how one leads to the next. */
function StrategyLine({ steps }: { steps: { label: string; text: string }[] }) {
  return (
    <ol aria-label="How this strategy works" className="flex flex-col items-stretch gap-2 lg:flex-row lg:gap-0">
      {steps.map((s, i) => (
        <Fragment key={s.label}>
          {i > 0 && (
            <li aria-hidden className="flex shrink-0 items-center justify-center text-muted-foreground lg:w-7">
              <ArrowRight className="h-4 w-4 rotate-90 lg:rotate-0" />
            </li>
          )}
          <li className={clsx("panel flex-1 !p-3.5 lg:min-w-0", i === 0 && "ring-2 ring-primary/70")}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{s.label}</div>
            <div className="mt-1 break-words text-sm font-medium leading-snug text-foreground">{s.text}</div>
          </li>
        </Fragment>
      ))}
    </ol>
  );
}

/** One bar a row, with a mark where it should be. */
function Bars({ rows, color, unit }: { rows: Pick<MixRow, "name" | "posts" | "share" | "target" | "note">[]; color: string; unit: string }) {
  const marked = rows.some((r) => r.target !== null);
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.name} className="space-y-1 text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 break-words font-medium text-foreground">
              {r.name}
              {r.note && <span className="ml-1.5 font-normal text-muted-foreground">{r.note}</span>}
            </span>
            <span className="shrink-0 whitespace-nowrap text-muted-foreground">
              {posts(r.posts)}, {r.share}%{r.target !== null && ` (aim ${r.target}%)`}
            </span>
          </div>
          <div className="relative h-2.5 rounded-full bg-fill-tertiary">
            <div className="h-full rounded-full" style={{ width: `${r.share}%`, background: color }} />
            {r.target !== null && <span aria-hidden className="absolute -inset-y-0.5 w-0.5 rounded bg-foreground" style={{ left: `calc(${Math.min(100, r.target)}% - 1px)` }} />}
          </div>
        </div>
      ))}
      {marked && <p className="text-[11px] text-muted-foreground">The upright mark is the share each {unit} should get.</p>}
    </div>
  );
}

function Stages({ rows }: { rows: ReturnType<typeof stageMix> }) {
  return (
    <div className="space-y-3">
      <div aria-hidden className="flex h-7 gap-0.5 overflow-hidden rounded-lg">
        {rows.filter((r) => r.posts > 0).map((r) => (
          <div key={r.id} className="h-full" style={{ flex: r.posts, background: STAGE_COLOR[r.id] }} />
        ))}
      </div>
      <ul className="space-y-1.5 text-xs">
        {rows.map((r) => (
          <li key={r.id} className="flex items-baseline gap-2">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: STAGE_COLOR[r.id] }} />
            <span className="min-w-0 flex-1">
              <span className="font-medium text-foreground">{r.name}</span> <span className="text-muted-foreground">{r.note}</span>
            </span>
            <span className="shrink-0 text-muted-foreground">
              {posts(r.posts)}, {r.share}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Rates({ rows }: { rows: ReturnType<typeof platformRates> }) {
  const weekly = rows.some((r) => r.perWeek !== null);
  const most = Math.max(1, ...rows.map((r) => Math.max(r.perWeek ?? r.posts, weekly ? (r.aim ?? 0) : 0)));
  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const value = r.perWeek ?? r.posts;
        return (
          <div key={r.name} className="space-y-1 text-xs">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium text-foreground">{r.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {r.perWeek !== null ? `${r.perWeek} a week` : posts(r.posts)}
                {weekly && r.aim !== null && ` (aim ${r.aim})`}
              </span>
            </div>
            <div className="relative h-2.5 rounded-full bg-fill-tertiary">
              <div className="h-full rounded-full" style={{ width: `${(value / most) * 100}%`, background: BLUE }} />
              {weekly && r.aim !== null && <span aria-hidden className="absolute -inset-y-0.5 w-0.5 rounded bg-foreground" style={{ left: `calc(${(r.aim / most) * 100}% - 1px)` }} />}
            </div>
            {r.goal && <p className="text-muted-foreground">{r.goal}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** Campaigns as bars and posts as dots, on one line of days. */
function Days({ line }: { line: Timeline }) {
  const n = line.days.length;
  const left = (i: number) => `${(i / n) * 100}%`;
  const every = Math.max(1, Math.ceil(n / 8));
  return (
    <div className="overflow-x-auto pb-1">
      <div className="min-w-[520px] space-y-3">
        <div className="relative h-4 text-[11px] text-muted-foreground">
          {line.days.map((d, i) => (i % every === 0 && i <= n - Math.min(every, n > 8 ? 2 : 1) ? <span key={d} className="absolute whitespace-nowrap" style={{ left: left(i) }}>{planDay(d)}</span> : null))}
        </div>
        {line.campaigns.map((c, i) => (
          <div key={c.name} className="space-y-1">
            <div className="text-xs">
              <span className="font-medium text-foreground">{c.name}</span>{" "}
              <span className="text-muted-foreground">
                {c.from === c.to ? planDay(line.days[c.from]!) : `${planDay(line.days[c.from]!)} to ${planDay(line.days[c.to]!)}`}
                {c.channels.length > 0 && `, ${c.channels.join(" and ")}`}
              </span>
            </div>
            <div className="relative h-3 rounded-full bg-fill-tertiary">
              <div className="absolute h-full rounded-full" style={{ left: left(c.from), width: `${((c.to - c.from + 1) / n) * 100}%`, background: [GREEN, BLUE, ORANGE][i % 3] }} />
            </div>
          </div>
        ))}
        <div className="grid border-t border-border/60 pt-1.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {line.posts.map((count, i) => (
            <div key={line.days[i]} className="flex flex-col items-center gap-0.5" title={`${planDay(line.days[i]!)}: ${count ? posts(count) : "no post"}`}>
              {Array.from({ length: Math.min(count, 4) }, (_, k) => (
                <span key={k} className="h-2 w-2 rounded-full bg-primary" />
              ))}
            </div>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">Each dot is a post going out that day.</p>
      </div>
    </div>
  );
}

interface Props {
  source: StrategySource;
  /** The brand's own pillars and the share each should get. */
  pillars: { name: string; target: number }[];
  /** What the published posts of this plan have reached so far. */
  results: GoalResults | null;
  /** Shown where the goal would be, for a plan made before goals existed. */
  addGoal: ReactNode;
  /** The planned posts, shown between the goal and the pictures. */
  children: ReactNode;
}

/** The whole strategy in pictures. The counts come from the planned posts, so they always match the calendar. */
export function StrategyOverview({ source, pillars, results, addGoal, children }: Props) {
  const goal = planGoal(source.sections);
  const learned = planLearned(source.sections);
  const byPillar = pillarMix(source, pillars);
  const byStage = stageMix(source);
  const byFormat = formatMix(source);
  const rates = platformRates(source);
  const line = planTimeline(source);
  const progress = goal ? goalProgress(goal, results) : null;
  const themes = byPillar.filter((p) => p.name !== "No pillar").map((p) => p.name);
  const channels = goal?.channels.length ? goal.channels : rates.map((r) => r.name);
  const steps = [
    { label: "Goal", text: goal?.statement ?? "" },
    { label: "For", text: goal?.audience ?? "" },
    { label: "We talk about", text: themes.slice(0, 5).join(", ") },
    { label: "On", text: channels.join(", ") },
    { label: "So that they", text: goal?.action ?? "" },
  ].filter((s) => s.text);

  return (
    <div className="space-y-5">
      {!goal && addGoal}
      {goal && steps.length > 1 && <StrategyLine steps={steps} />}

      {goal && (
        <div className={clsx("grid gap-5", goal.tests.length > 0 && "lg:grid-cols-2")}>
          <Card className="space-y-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-foreground">{goal.from === "you" ? "Your target" : "Suggested target"}</h3>
              <Target className="h-4 w-4 text-primary" />
            </div>
            <p className="text-3xl font-semibold text-foreground">
              {goal.target.toLocaleString("en-US")} <span className="text-sm font-normal text-muted-foreground">{GOAL_METRICS[goal.metric].label}</span>
            </p>
            {progress ? (
              <div className="space-y-1.5">
                <div role="progressbar" aria-label="Progress towards the target" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100} className="h-3 overflow-hidden rounded-full bg-fill-tertiary">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${progress.percent}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {progress.value.toLocaleString("en-US")} so far, {progress.percent}% of the target, from {posts(results!.posts)} that went out.
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {GOAL_METRICS[goal.metric].measured ? "No results yet. Progress shows here once posts from this plan are out." : `Social networks do not report ${GOAL_METRICS[goal.metric].label}, so count these yourself.`}
              </p>
            )}
            {goal.why && <p className="text-sm text-muted-foreground">{goal.why}</p>}
          </Card>
          {goal.tests.length > 0 && (
            <Card className="space-y-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-foreground">What we will test</h3>
                <FlaskConical className="h-4 w-4 text-primary" />
              </div>
              <ul className="space-y-2.5 text-sm">
                {goal.tests.map((t) => (
                  <li key={t.test}>
                    <p className="font-medium text-foreground">{t.test}</p>
                    {t.learn && <p className="text-xs text-muted-foreground">{t.learn}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      {learned && <PlanLessons learned={learned} />}

      {children}

      {line && line.days.length > 1 && (
        <Picture title="Timeline" hint={line.campaigns.length ? "When each campaign runs, and the days posts go out" : "The days posts go out"}>
          <Days line={line} />
        </Picture>
      )}

      {source.calendar.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-2">
          {byPillar.length > 0 && (
            <Picture title="Posts by pillar" hint="What the posts are about">
              <Bars rows={byPillar} color={GREEN} unit="pillar" />
            </Picture>
          )}
          {byStage.length > 0 && (
            <Picture title="Posts by buyer stage" hint="Who each post is written for">
              <Stages rows={byStage} />
            </Picture>
          )}
          <Picture title={source.scope === "day" ? "Posts by platform" : "How often we post"} hint="Counted from the posts in this plan">
            <Rates rows={rates} />
          </Picture>
          <Picture title="Posts by format" hint="What has to be made">
            <Bars rows={byFormat} color={ORANGE} unit="format" />
          </Picture>
        </div>
      )}
    </div>
  );
}
