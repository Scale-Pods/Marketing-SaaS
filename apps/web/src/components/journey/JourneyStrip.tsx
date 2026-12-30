import Link from "next/link";
import { Check } from "lucide-react";
import { clsx } from "clsx";
import type { JourneyStep, JourneyStepId } from "@growth-os/shared";

/** The steps in a row: ticked when done, filled for the screen that is open, ringed for the one to do next. */
export function JourneyStrip({ steps, current, next }: { steps: JourneyStep[]; current?: JourneyStepId; next?: JourneyStepId }) {
  const at = steps.findIndex((s) => s.id === current);
  return (
    <nav aria-label="Your journey">
      {at >= 0 && (
        <p className="mb-2 text-xs font-semibold text-foreground sm:hidden">
          Step {at + 1} of {steps.length}: {steps[at]!.label}
        </p>
      )}
      <ol className="flex items-center">
        {steps.map((s, i) => {
          const here = s.id === current;
          return (
            <li key={s.id} className={clsx("flex items-center", i > 0 && "min-w-0 flex-1")}>
              {i > 0 && <span aria-hidden className={clsx("mx-1 h-px min-w-[6px] flex-1 lg:mx-2", steps[i - 1]!.done ? "bg-primary/60" : "bg-border")} />}
              <Link
                href={s.href}
                aria-current={here ? "step" : undefined}
                title={s.label}
                className="group flex shrink-0 items-center gap-1.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span
                  className={clsx(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
                    here ? "bg-primary text-ctaText" : s.done ? "bg-primary/20 text-primary" : "bg-fill-secondary text-muted-foreground",
                    s.id === next && "ring-2 ring-secondary",
                  )}
                >
                  {s.done && !here ? <Check aria-hidden className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className={clsx("hidden text-xs group-hover:text-foreground xl:inline", here ? "font-semibold text-foreground" : "text-muted-foreground")}>{s.label}</span>
                <span className="sr-only xl:hidden">{s.label}</span>
                {s.done && <span className="sr-only">, done</span>}
                {s.id === next && <span className="sr-only">, next</span>}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
