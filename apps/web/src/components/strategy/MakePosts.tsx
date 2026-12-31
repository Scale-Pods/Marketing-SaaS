"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Coins, Loader2, Palette, Play, Sparkles, Square } from "lucide-react";
import { creditsText, getStudioStyle, planRunCovered, planRunWords, type PlanRunPostState, type PlanRunStatus } from "@growth-os/shared";
import { makePlanPostsAction, setPlanRunAction } from "@/app/(app)/strategy/run-actions";
import { CREDITS_CHANGED } from "@/components/CreditsPill";
import { StudioLookPicker } from "@/components/studio/StudioLookPicker";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { planDay } from "@/lib/plan-day";
import type { PlanRunOffer } from "@/lib/plan-run";
import { createClient } from "@/lib/supabase/client";

export interface PlanRunView {
  id: string;
  status: PlanRunStatus;
  stopReason: string | null;
  posts: { id: string; state: PlanRunPostState; makeOn: string; credits: number }[];
}

const CHECK_MS = 5_000;
const posts = (n: number) => `${n} ${n === 1 ? "post" : "posts"}`;

/** Refreshes the page when a post moves on. Only while something is being made and someone is looking. */
function useRunUpdates(run: PlanRunView | null, active: boolean) {
  const router = useRouter();
  const jobs = useRef<string | null>(null);
  useEffect(() => {
    if (!run || !active) return;
    // Compared with what is on screen, not with the first check: a post that finished during a refresh is not missed.
    const shown = new Map(run.posts.map((p) => [p.id, p.state]));
    const supabase = createClient();
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const { data } = await supabase.from("plan_run_posts").select("id, state, job_id").eq("run_id", run.id).order("id");
      if (!data) return;
      const now = JSON.stringify(data.map((p) => p.job_id));
      const stepped = jobs.current !== null && jobs.current !== now;
      if (stepped || data.some((p) => shown.get(p.id) !== p.state)) {
        router.refresh();
        window.dispatchEvent(new Event(CREDITS_CHANGED));
      }
      jobs.current = now;
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [run, active, router]);
}

/** One click makes a plan's posts: what it makes and costs first, then how it is going, with a way to stop. */
export function MakePosts({ strategyId, approved, offer, run, today }: { strategyId: string; approved: boolean; offer: PlanRunOffer | null; run: PlanRunView | null; today: string }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [look, setLook] = useState(offer?.look ?? "");
  const [modelId, setModelId] = useState(offer?.defaultModel ?? "");
  const [choosing, setChoosing] = useState(false);

  const open = run?.posts.filter((p) => p.state === "waiting" || p.state === "making") ?? [];
  const failed = run?.posts.filter((p) => p.state === "failed") ?? [];
  const done = run?.posts.filter((p) => p.state === "done").length ?? 0;
  const busy = run?.status === "running" && open.some((p) => p.state === "making" || p.makeOn <= today);
  const later = open.filter((p) => p.makeOn > today).map((p) => p.makeOn).sort()[0];
  useRunUpdates(run, busy);

  function act(work: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, said: string) {
    startTransition(async () => {
      const res = await work();
      if (!res.ok) notify(res.error.message, "error");
      else notify(said, "success");
      router.refresh();
    });
  }

  const model = offer?.models.find((m) => m.id === modelId) ?? offer?.models[0];
  const picks = offer?.picks ?? [];
  const total = model?.credits.reduce((a, b) => a + b, 0) ?? 0;
  const now = picks.filter((p) => p.makeOn <= today).length;
  const covered = model && offer ? planRunCovered(model.credits, offer.balance) : 0;
  const pictures = picks.some((p) => p.kind === "picture");

  return (
    <>
      {run && open.length > 0 && (
        <Card className="space-y-3 p-5" aria-live="polite">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                {busy && <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />}
                {run.status === "stopped" ? "Making posts has stopped" : busy ? "Your posts are being made" : `${posts(open.length)} still to come`}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {run.status === "stopped"
                  ? (run.stopReason ?? `${posts(open.length)} left. Posts already made are kept.`)
                  : busy
                    ? "You can leave this page. You are told when they are ready to check."
                    : `The next ones are made on ${planDay(later!)}, a week before they go out.`}
              </p>
            </div>
            {offer &&
              (run.status === "stopped" ? (
                <Button onClick={() => act(() => setPlanRunAction({ strategyId, running: true }), "Carrying on")} loading={isPending} className="min-h-[40px]">
                  <Play className="mr-1.5 h-4 w-4" /> Carry on
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => act(() => setPlanRunAction({ strategyId, running: false }), "Stopped. A step already running is finished first.")} loading={isPending} className="min-h-[40px]">
                  <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
                </Button>
              ))}
          </div>
          <div>
            <div role="progressbar" aria-label="Posts made" aria-valuemin={0} aria-valuemax={run.posts.length} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-fill-tertiary">
              <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(done / run.posts.length) * 100}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {done} of {run.posts.length} made
            </p>
          </div>
        </Card>
      )}

      {run && failed.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5" role="alert">
          <p className="flex min-w-0 flex-1 basis-60 items-start gap-2.5 text-sm text-foreground">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <span>
              {posts(failed.length)} could not be made. The reason is on {failed.length === 1 ? "its card" : "each card"} below. What was finished is not paid for again.
            </span>
          </p>
          {offer && model && approved && (
            <Button variant="ghost" onClick={() => act(() => makePlanPostsAction({ strategyId, styleId: look, model: model.id, retry: failed.map((p) => p.id) }), "Trying again")} loading={isPending} className="min-h-[40px]">
              Try again (up to {creditsText(failed.reduce((a, p) => a + p.credits, 0))})
            </Button>
          )}
        </Card>
      )}

      {offer && model && picks.length > 0 && (
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-72 space-y-1">
              <h2 className="text-base font-semibold text-foreground">{open.length > 0 ? `Make ${posts(picks.length)} more` : picks.length === 1 ? "Make the last post" : `Make all ${posts(picks.length)} with one click`}</h2>
              <p className="text-xs text-muted-foreground">
                {planRunWords(picks)}. Each is written and designed for its day, then waits for you to check. Nothing is published until someone approves it.
              </p>
              {now < picks.length && (
                <p className="text-xs text-muted-foreground">
                  {now > 0 ? `${now === 1 ? "The first is" : `The first ${now} are`} made now, the others` : "Each is made"} a week before {now > 0 ? "they go" : "it goes"} out, so a post you change or drop has cost nothing.
                </p>
              )}
            </div>
            <Button
              onClick={() => act(() => makePlanPostsAction({ strategyId, styleId: look, model: model.id, approve: !approved }), `${posts(picks.length)} on the way`)}
              loading={isPending}
              disabled={covered === 0}
              className="min-h-[40px]"
            >
              <Sparkles className="mr-1.5 h-4 w-4" /> {approved ? "Make the posts" : "Approve and make the posts"}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="panel inline-flex items-center gap-1.5 !rounded-full px-3 py-1.5 font-medium text-primary">
              <Coins className="h-3.5 w-3.5" /> About {creditsText(total)}
              {now > 0 && now < picks.length && `, ${model.credits.slice(0, now).reduce((a, b) => a + b, 0)} of them now`}
            </span>
            <span className="text-muted-foreground">You have {offer.balance}.</span>
            {covered < picks.length && (
              <span className="text-foreground">
                {covered === 0 ? "Add credits to start." : `That covers about the first ${posts(covered)}. It then stops and tells you.`}
              </span>
            )}
          </div>

          {pictures && (
            <div className="space-y-3 border-t border-border/60 pt-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                <button type="button" aria-expanded={choosing} onClick={() => setChoosing((v) => !v)} className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <Palette className="h-3.5 w-3.5" /> Look of the pictures: {getStudioStyle(look)?.label ?? look}
                </button>
                {offer.models.length > 1 && (
                  <label className="inline-flex items-center gap-2">
                    Pictures by
                    <select value={model.id} onChange={(e) => setModelId(e.target.value)} className="input !w-auto !py-1.5 text-xs">
                      {offer.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {choosing && (
                <StudioLookPicker
                  value={look}
                  onChange={(s) => {
                    setLook(s.id);
                    setChoosing(false);
                  }}
                />
              )}
            </div>
          )}

          {offer.skipped.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {offer.skipped.map((s) => (
                <li key={s.id}>
                  Not made: {s.title}. {s.reason}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
