"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import type { SetupStep } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";

/** Setting up that is not a step of the journey. Ticks itself off from what is really there, and goes away when all is done. */
export function GettingStarted({ steps, storageKey }: { steps: SetupStep[]; storageKey: string }) {
  // shown only once the browser has said it was not hidden, so it does not flash up and vanish
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(localStorage.getItem(storageKey) !== "hidden"), [storageKey]);

  const done = steps.filter((s) => s.done).length;
  if (!shown || done === steps.length) return null;
  const next = steps.find((s) => !s.done)!;

  return (
    <Card className="mt-6 space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          Finish setting up <span className="text-xs font-normal text-muted-foreground">· {done} of {steps.length} done</span>
        </h2>
        <button
          type="button"
          onClick={() => {
            localStorage.setItem(storageKey, "hidden");
            setShown(false);
          }}
          className="text-xs text-muted-foreground underline"
        >
          Hide this list
        </button>
      </div>
      <ul className="space-y-2">
        {steps.map((s) => (
          <li key={s.id} className="panel flex flex-wrap items-center gap-3 !p-3">
            <span aria-hidden className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${s.done ? "border-primary bg-primary/20 text-primary" : "border-border"}`}>
              {s.done && <Check className="h-3 w-3" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block text-sm font-semibold ${s.done ? "text-muted-foreground line-through" : "text-foreground"}`}>{s.title}</span>
              {!s.done && <span className="block text-xs text-muted-foreground">{s.hint}</span>}
              {s.done && <span className="sr-only">Done</span>}
            </span>
            {!s.done && (
              <Link href={s.href} className={`${s === next ? "btn-primary" : "btn-ghost"} inline-flex min-h-[36px] items-center text-xs`}>
                Open
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
