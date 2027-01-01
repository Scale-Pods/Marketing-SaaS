import type { profileStrength } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { CountUp } from "@/components/ui/CountUp";

/** How complete the saved profile is, and the one answer that would help most next. */
export function ProfileStrength({ strength, onOpen }: { strength: ReturnType<typeof profileStrength>; onOpen: (part: string) => void }) {
  const { score, label, parts, next } = strength;
  const done = parts.filter((p) => p.done).length;
  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-foreground">
          Profile strength: {label} <span className="text-sm font-normal tabular-nums text-muted-foreground">(<CountUp value={`${score}%`} />)</span>
        </h3>
        {next && (
          <button type="button" onClick={() => onOpen(next.id)} className="btn-ghost min-h-[36px] text-xs !px-3.5 !py-2">
            Add: {next.label.toLowerCase()}
          </button>
        )}
      </div>
      <div role="progressbar" aria-label="Profile strength" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} className="h-2 overflow-hidden rounded-full bg-fill-tertiary">
        <div className="h-full rounded-full bg-gradient-to-r from-secondary to-primary transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${score}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{next ? `${done} of ${parts.length} answered. Next, ${next.label.toLowerCase()}: ${next.why}.` : "Everything that helps the AI is filled in."}</p>
    </Card>
  );
}
