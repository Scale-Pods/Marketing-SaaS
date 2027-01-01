import { Check } from "lucide-react";
import { clsx } from "clsx";

/** Where someone is in a short row of steps. The line fills as they go on. `at` counts from 0. */
export function Stepper({ steps, at }: { steps: readonly string[]; at: number }) {
  return (
    <div>
      <p className="sr-only">
        Step {at + 1} of {steps.length}: {steps[at]}
      </p>
      <ol aria-hidden className="flex items-start">
        {steps.map((label, i) => (
          <li key={label} className={clsx("flex items-start", i > 0 && "flex-1")}>
            {i > 0 && (
              <span className="mx-2 mt-[13px] h-0.5 flex-1 overflow-hidden rounded-full bg-fill-secondary">
                <span className="block h-full origin-left bg-primary transition-transform duration-500 motion-reduce:transition-none" style={{ transform: `scaleX(${i <= at ? 1 : 0})` }} />
              </span>
            )}
            <span className="flex w-16 flex-col items-center gap-1.5 text-center">
              <span
                className={clsx(
                  "flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-300",
                  i < at ? "bg-primary/20 text-primary" : i === at ? "bg-primary text-ctaText" : "bg-fill-secondary text-muted-foreground",
                )}
              >
                {i < at ? <Check className="h-4 w-4" /> : i + 1}
              </span>
              <span className={clsx("text-[11px] leading-tight", i === at ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
