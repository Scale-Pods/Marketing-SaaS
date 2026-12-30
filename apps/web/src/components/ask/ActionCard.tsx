"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { ASK_ACTION_BUTTONS } from "@growth-os/shared";
import { confirmAskActionAction, dismissAskActionAction } from "@/app/(app)/ask/actions";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import type { ChatCard } from "./types";

/** One suggestion. Nothing has happened until "done" says so, which only the server's reply can. */
export function ActionCard({ card }: { card: ChatCard }) {
  const { notify } = useToast();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [state, setState] = useState({ status: card.status, number: card.ticketNumber });

  const press = () =>
    startTransition(async () => {
      const res = await confirmAskActionAction({ actionId: card.id });
      if (!res.ok) return notify(res.error.message, "error");
      setState({ status: "done", number: res.data.ticketNumber });
      router.refresh();
    });
  const dismiss = () =>
    startTransition(async () => {
      const res = await dismissAskActionAction({ actionId: card.id });
      if (!res.ok) return notify(res.error.message, "error");
      setState({ status: "dismissed", number: null });
    });

  return (
    <section aria-label={card.show.title} className="panel max-w-xl space-y-2 !p-3">
      <h3 className="break-words text-sm font-semibold text-foreground">{card.show.title}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {card.show.rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {state.status === "pending" ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={isPending} onClick={press} className="min-h-[36px] text-xs">{ASK_ACTION_BUTTONS[card.kind]}</Button>
          <Button type="button" variant="ghost" disabled={isPending} onClick={dismiss} className="min-h-[36px] text-xs">Dismiss</Button>
        </div>
      ) : state.status === "done" ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
          Done.
          {state.number !== null && <Link href={`/board?ticket=${state.number}`} className="underline underline-offset-2">Open T-{state.number}</Link>}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Dismissed. Nothing was done.</p>
      )}
    </section>
  );
}
