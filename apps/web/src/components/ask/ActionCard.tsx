"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, CheckCircle2, Loader2 } from "lucide-react";
import { ASK_ACTION_BUTTONS } from "@growth-os/shared";
import type { PlanBuild } from "@growth-os/db";
import { confirmAskActionAction, dismissAskActionAction } from "@/app/(app)/ask/actions";
import { CREDITS_CHANGED } from "@/components/CreditsPill";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { createClient } from "@/lib/supabase/client";
import type { ChatCard } from "./types";

type Build = Pick<PlanBuild, "state" | "message" | "strategy_id" | "want_plan" | "want_trends">;
const MAKING = { report: "Making the Intelligence report…", trends: "Looking for trends…", writing: "Writing the plan…" } as const;
const CHECK_MS = 5_000;

/** Follows a plan that is being made, while someone is looking. */
function useBuild(id: string | undefined): Build | null {
  const [build, setBuild] = useState<Build | null>(null);
  const over = build?.state === "done" || build?.state === "failed";
  useEffect(() => {
    if (!id || over) return;
    const supabase = createClient();
    const look = async () => {
      if (document.hidden) return;
      const { data } = await supabase.from("plan_builds").select("state, message, strategy_id, want_plan, want_trends").eq("id", id).maybeSingle();
      if (!data) return;
      setBuild(data);
      if (data.state === "done" || data.state === "failed") window.dispatchEvent(new Event(CREDITS_CHANGED));
    };
    void look();
    const timer = setInterval(look, CHECK_MS);
    return () => clearInterval(timer);
  }, [id, over]);
  return build;
}

/** One suggestion. Nothing has happened until "done" says so, which only the server's reply can. */
export function ActionCard({ card, onSay }: { card: ChatCard; onSay: (words: string) => void }) {
  const { notify } = useToast();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [state, setState] = useState({ status: card.status, number: card.ticketNumber, result: card.result });
  const build = useBuild(state.result?.build);

  const press = () =>
    startTransition(async () => {
      const res = await confirmAskActionAction({ actionId: card.id, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (!res.ok) return notify(res.error.message, "error");
      setState({ status: "done", number: res.data.ticketNumber, result: res.data.result });
      router.refresh();
    });
  const dismiss = () =>
    startTransition(async () => {
      const res = await dismissAskActionAction({ actionId: card.id });
      if (!res.ok) return notify(res.error.message, "error");
      setState({ status: "dismissed", number: null, result: null });
    });

  const { result } = state;
  const making = build && build.state !== "done" && build.state !== "failed" ? MAKING[build.state] : null;
  const failed = build?.state === "failed";
  const text = !result ? "Done." : making ? `${making} You can leave this page.` : failed ? `It stopped. ${build.message ?? ""}` : build ? (build.want_plan ? "Your plan is ready to check." : build.want_trends ? "Your trends are ready." : "Your report is ready.") : result.text;
  const href = build?.state === "done" && build.strategy_id ? `/strategy/${build.strategy_id}` : result?.href;
  // The next step is offered once this one is really over.
  const say = result?.say && (!result.build || build?.state === "done") ? result.say : null;

  return (
    <section aria-label={card.show.title} className="panel max-w-xl space-y-2 !p-3">
      <h3 className="break-words text-sm font-semibold text-foreground">{card.show.title}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {card.show.rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="max-w-[9rem] break-words text-muted-foreground sm:max-w-[14rem]">{label}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {state.status === "pending" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={isPending} loading={isPending} onClick={press} className="min-h-[36px] text-xs">{card.show.button ?? ASK_ACTION_BUTTONS[card.kind]}</Button>
          <Button type="button" variant="ghost" disabled={isPending} onClick={dismiss} className="min-h-[36px] text-xs">Dismiss</Button>
          <span className="text-xs text-muted-foreground">Not done yet</span>
        </div>
      ) : state.status === "running" ? (
        <p className="text-xs text-muted-foreground">It is being done. Open this chat again in a moment to see how it went.</p>
      ) : state.status === "done" ? (
        <div className="space-y-2" aria-live="polite">
          <p className={`flex items-start gap-1.5 text-xs font-semibold ${failed ? "text-destructive" : "text-primary"}`}>
            {making ? <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden /> : failed ? <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> : <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span>
              {text}{" "}
              {state.number !== null && <Link href={`/board?ticket=${state.number}`} className="underline underline-offset-2">Open T-{state.number}</Link>}
              {href && <Link href={href} className="underline underline-offset-2">{making ? "See how it is going" : "Open it"}</Link>}
            </span>
          </p>
          {say && (
            <button type="button" onClick={() => onSay(say)} className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-border px-3 text-xs font-semibold text-foreground hover:bg-fill-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              Next: {say} <ArrowRight className="h-3 w-3" aria-hidden />
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Dismissed. Nothing was done.</p>
      )}
    </section>
  );
}
