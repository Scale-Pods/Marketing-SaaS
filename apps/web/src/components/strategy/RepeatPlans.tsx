"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CalendarClock, Coins, Loader2, Repeat, Settings2, Sparkles } from "lucide-react";
import {
  GOAL_METRICS,
  PLAN_REPEAT_LEAD_DAYS,
  PLAN_REPEAT_MAX_AHEAD_DAYS,
  STRATEGY_GOALS,
  addDays,
  creditsText,
  firstStartProblem,
  planMadeOn,
  repeatEvery,
  repeatPrice,
  suggestedFirstStart,
  suggestedLimit,
  type AiChoiceId,
  type AiOption,
  type RepeatScope,
  type StrategyGoalId,
} from "@growth-os/shared";
import { makeNextPlanNowAction, savePlanRepeatAction, stopPlanRepeatAction } from "@/app/(app)/strategy/repeat-actions";
import { CREDITS_CHANGED } from "@/components/CreditsPill";
import { AiPicker } from "@/components/ai/AiPicker";
import { Chip } from "@/components/trend-alerts/Chip";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { planDay } from "@/lib/plan-day";
import type { PlanRepeatState } from "@/lib/plan-repeat";
import { createClient } from "@/lib/supabase/client";

interface Props {
  brandId: string;
  state: PlanRepeatState;
  aiOptions: Record<RepeatScope, AiOption[]>;
  /** Today (UTC), as the server counts it. */
  today: string;
}

const CHECK_MS = 5_000;
const optionFor = (options: AiOption[], id: AiChoiceId) => options.find((o) => o.id === id) ?? options[0]!;

/** The next plan made by itself: off, on, or being made, with its limit and what happened last. */
export function RepeatPlans({ brandId, state, aiOptions, today }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const { repeat, runs, canChange } = state;
  const on = repeat?.status === "on";
  // What happened before it was set up again no longer matters, except a plan still being made.
  const last = runs[0] && repeat && (runs[0].created_at >= repeat.on_since || runs[0].state === "trends" || runs[0].state === "writing") ? runs[0] : undefined;
  // The one that failed or was skipped gets its turn first, while its first day is still ahead.
  const nowStart = repeat && last && (last.state === "failed" || last.state === "skipped") && last.starts_on > today && last.starts_on < repeat.next_start ? last.starts_on : repeat?.next_start;
  const busy = last?.state === "trends" || last?.state === "writing" || Boolean(on && repeat.make_now);

  // While a plan is being made, the page follows by itself.
  const shown = last ? `${last.id} ${last.state}` : "";
  const repeatId = repeat?.id;
  useEffect(() => {
    if (!busy || !repeatId) return;
    const supabase = createClient();
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const { data } = await supabase.from("plan_repeat_runs").select("id, state").eq("repeat_id", repeatId).order("created_at", { ascending: false }).limit(1);
      if (data?.[0] && `${data[0].id} ${data[0].state}` !== shown) {
        router.refresh();
        window.dispatchEvent(new Event(CREDITS_CHANGED));
      }
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [busy, repeatId, shown, router]);

  function act(work: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, said: string) {
    startTransition(async () => {
      const res = await work();
      notify(res.ok ? said : res.error.message, res.ok ? "success" : "error");
      if (res.ok) {
        setEditing(false);
        setAsking(false);
      }
      router.refresh();
    });
  }

  const price = repeat ? repeatPrice(optionFor(aiOptions[repeat.scope], repeat.ai), repeat.fresh_trends ? repeat.trend_credits : 0) : null;

  return (
    <Card className="space-y-3 p-5" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            {busy ? <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden /> : <Repeat className="h-4 w-4 text-primary" aria-hidden />}
            {busy ? "Your next plan is being made" : on ? `A new plan ${repeatEvery(repeat.scope)}` : "Next plans by themselves"}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {busy
              ? `${last?.state === "trends" ? "First it looks for fresh trends, then it writes the plan." : "It takes a few minutes."} You can leave this page. You are told when it is ready to check.`
              : on
                ? `The next one starts on ${planDay(repeat.next_start)} and is made on ${planDay(planMadeOn(repeat.next_start, today))}. You approve it before any post is made.`
                : `The app can make the plan for each next week or month, ${PLAN_REPEAT_LEAD_DAYS} days before it starts, using what worked in your past posts. You still approve every plan.`}
          </p>
        </div>
        {canChange && (
          <div className="flex flex-wrap gap-2">
            {on && !busy && (
              <Button variant="ghost" onClick={() => setAsking(true)} loading={isPending && asking} className="min-h-[40px]">
                <Sparkles className="mr-1.5 h-4 w-4" /> Make it now
              </Button>
            )}
            <Button variant={on ? "ghost" : "primary"} onClick={() => setEditing(true)} className="min-h-[40px]">
              <Settings2 className="mr-1.5 h-4 w-4" /> {on ? "Change" : "Set it up"}
            </Button>
          </div>
        )}
      </div>

      {repeat && !on && repeat.stop_reason && (
        <p role="alert" className="flex items-start gap-2 text-sm text-foreground">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /> {repeat.stop_reason}
        </p>
      )}
      {on && (
        <div className="space-y-1.5">
          <div role="progressbar" aria-label="Credits used this month" aria-valuemin={0} aria-valuemax={repeat.monthly_limit} aria-valuenow={Math.min(state.spent, repeat.monthly_limit)} className="h-2 overflow-hidden rounded-full bg-fill-tertiary">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (state.spent / repeat.monthly_limit) * 100)}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {state.spent} of {creditsText(repeat.monthly_limit)} used this month. Each plan costs about {price!.about}.
          </p>
        </div>
      )}
      {on && !busy && (last?.state === "skipped" || last?.state === "failed") && last.message && (
        <p role="alert" className="flex items-start gap-2 text-sm text-foreground">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <span>
            The plan for {planDay(last.starts_on)} was not made. {last.message}
          </span>
        </p>
      )}
      {on && !busy && last?.state === "done" && last.strategy_id && (
        <p className="text-xs text-muted-foreground">
          The last one starts on {planDay(last.starts_on)}.{" "}
          <Link href={`/strategy/${last.strategy_id}`} className="font-semibold text-primary hover:underline">
            Open it
          </Link>
        </p>
      )}
      {!canChange && !on && <p className="text-xs text-muted-foreground">An owner or admin can turn this on.</p>}

      {editing && (
        <RepeatSettings
          state={state}
          aiOptions={aiOptions}
          today={today}
          busy={isPending}
          onClose={() => setEditing(false)}
          onSave={(input) => act(() => savePlanRepeatAction({ brandId, ...input }), "Saved. The next plan makes itself")}
          onStop={on ? () => act(() => stopPlanRepeatAction({ brandId }), "Turned off. No more plans are made by themselves") : null}
        />
      )}
      {on && (
        <ConfirmDialog
          open={asking}
          title="Make the next plan now?"
          message={`It is the plan that starts on ${planDay(nowStart!)}. The one after it follows on its own day.`}
          costLine={`About ${creditsText(price!.about)}, never more than ${price!.most}`}
          confirmLabel="Make it now"
          busy={isPending}
          onConfirm={() => act(() => makeNextPlanNowAction({ brandId }), "Your next plan is on the way")}
          onCancel={() => setAsking(false)}
        />
      )}
    </Card>
  );
}

interface Settings {
  scope: RepeatScope;
  firstStart: string;
  goal?: StrategyGoalId;
  goalTarget?: number;
  ai: AiChoiceId;
  freshTrends: boolean;
  monthlyLimit: number;
}

function RepeatSettings({ state, aiOptions, today, busy, onClose, onSave, onStop }: Pick<Props, "state" | "aiOptions" | "today"> & { busy: boolean; onClose: () => void; onSave: (s: Settings) => void; onStop: (() => void) | null }) {
  const { repeat, trends, currentEnds } = state;
  const [scope, setScope] = useState<RepeatScope>(repeat?.scope ?? "week");
  const [start, setStart] = useState(() => (repeat && !firstStartProblem(repeat.next_start, today) ? repeat.next_start : suggestedFirstStart(repeat?.scope ?? "week", currentEnds, today)));
  const [goal, setGoal] = useState<StrategyGoalId | "">(repeat?.goal ?? "");
  const [target, setTarget] = useState(repeat?.goal_target ? String(repeat.goal_target) : "");
  const [ai, setAi] = useState<AiChoiceId>(repeat?.ai ?? "fast");
  const [fresh, setFresh] = useState(Boolean(trends) && (repeat?.fresh_trends ?? true));
  // Follows the price until someone types their own.
  const [limit, setLimit] = useState<string | null>(repeat ? String(repeat.monthly_limit) : null);

  const picked = optionFor(aiOptions[scope], ai);
  const price = repeatPrice(picked, fresh && trends ? trends.credits : 0);
  const limitText = limit ?? String(suggestedLimit(scope, price));
  const problem = firstStartProblem(start, today);
  const tooLow = Number(limitText) < price.most;
  const metric = STRATEGY_GOALS.find((g) => g.id === goal)?.metric;

  return (
    <Modal open onClose={onClose} title="Next plans by themselves" size="lg">
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">How often</h3>
          <div className="flex flex-wrap gap-2">
            {(["week", "month"] as const).map((s) => (
              <Chip
                key={s}
                active={scope === s}
                onClick={() => {
                  if (s === scope) return;
                  setScope(s);
                  setStart(suggestedFirstStart(s, currentEnds, today));
                }}
              >
                {s === "week" ? "Every week" : "Every month"}
              </Chip>
            ))}
          </div>
        </section>

        <label className="block space-y-1.5 text-xs font-semibold text-foreground">
          The next plan starts on
          <input type="date" value={start} min={addDays(today, 1)} max={addDays(today, PLAN_REPEAT_MAX_AHEAD_DAYS)} onChange={(e) => setStart(e.target.value)} className="input block w-48 font-normal" />
          <span className={problem ? "block font-normal text-destructive" : "block font-normal text-muted-foreground"}>
            {problem ?? (
              <>
                <CalendarClock className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                Made on {planDay(planMadeOn(start, today))}
                {planMadeOn(start, today) === today ? ", so within a few minutes" : `, ${PLAN_REPEAT_LEAD_DAYS} days before`}. After that {repeatEvery(scope)}.
              </>
            )}
          </span>
        </label>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-foreground">Main goal</h3>
          <div className="flex flex-wrap gap-2">
            <Chip active={goal === ""} onClick={() => setGoal("")}>
              Suggest one each time
            </Chip>
            {STRATEGY_GOALS.map((g) => (
              <Chip key={g.id} active={goal === g.id} onClick={() => setGoal(g.id)}>
                {g.label}
              </Chip>
            ))}
          </div>
          {metric && (
            <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Your target for each plan, if you have one
              <input type="text" inputMode="numeric" maxLength={9} value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))} placeholder="Leave empty" className="input w-32 !py-1.5 font-normal" />
              {GOAL_METRICS[metric].label}
            </label>
          )}
        </section>

        <label className="flex items-start gap-2.5 text-sm text-foreground">
          <input type="checkbox" checked={fresh} disabled={!trends} onChange={(e) => setFresh(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
          <span>
            Look for fresh trends first
            <span className="block text-xs text-muted-foreground">
              {trends ? `In ${trends.sources.length === 1 ? "the source" : `the ${trends.sources.length} sources`} of your last scan, about ${creditsText(trends.credits)} each time.` : "Needs an Intelligence report first: it has the topics to search for."}
            </span>
          </span>
        </label>

        <AiPicker options={aiOptions[scope]} value={picked.id} onChange={setAi} disabled={busy} />

        <label className="block space-y-1.5 text-xs font-semibold text-foreground">
          Monthly limit
          <span className="flex items-center gap-2 font-normal text-muted-foreground">
            <input type="text" inputMode="numeric" maxLength={6} value={limitText} aria-invalid={tooLow} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} className="input w-28 !py-1.5" /> credits a month
          </span>
          <span className={tooLow ? "block font-normal text-destructive" : "block font-normal text-muted-foreground"}>
            {tooLow ? `One plan can take up to ${creditsText(price.most)}, so the limit has to be at least ${price.most}.` : "A plan that could pass it is not made, and you are told. Making the posts is separate: you start that yourself."}
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
          <span className="panel inline-flex items-center gap-1.5 !rounded-full px-3 py-1.5 text-xs font-medium text-primary">
            <Coins className="h-3.5 w-3.5" /> About {creditsText(price.about)} a plan, never more than {price.most}
          </span>
          <div className="flex flex-wrap gap-2">
            {onStop && (
              <Button variant="ghost" onClick={onStop} disabled={busy}>
                Turn off
              </Button>
            )}
            <Button
              onClick={() => onSave({ scope, firstStart: start, goal: goal || undefined, goalTarget: goal && Number(target) > 0 ? Number(target) : undefined, ai: picked.id, freshTrends: fresh && Boolean(trends), monthlyLimit: Number(limitText) })}
              loading={busy}
              disabled={Boolean(problem) || tooLow}
            >
              {onStop ? "Save" : "Turn on"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
