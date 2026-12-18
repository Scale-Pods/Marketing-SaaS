import { TrendingUp } from "lucide-react";
import type { TrendEvent } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";

export interface DayCount {
  day: string;
  mention_count: number;
}

const DAYS = 30;
const SENTIMENTS = [
  { key: "positive", label: "Positive", color: "var(--accent-green)" },
  { key: "mixed", label: "Mixed", color: "var(--accent-blue)" },
  { key: "neutral", label: "Neutral", color: "var(--text-muted)" },
  { key: "negative", label: "Negative", color: "var(--accent-orange)" },
] as const;

/** The last 30 days, oldest first, as YYYY-MM-DD (UTC, the same days the worker counts in). */
const lastDays = () => Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10));

/** A plain stacked bar chart: one column per day. */
function Bars({ days, stacks, label }: { days: string[]; stacks: { color: string; label: string; values: number[] }[]; label: string }) {
  const totals = days.map((_, i) => stacks.reduce((n, s) => n + (s.values[i] ?? 0), 0));
  const max = Math.max(1, ...totals);
  return (
    <div>
      <div className="flex h-44 items-end gap-[3px]" role="img" aria-label={`${label}, last ${DAYS} days. Highest day: ${Math.max(0, ...totals)}.`}>
        {days.map((day, i) => (
          <div key={day} className="flex h-full flex-1 flex-col-reverse" title={`${day.slice(5)}: ${stacks.map((s) => `${s.label} ${s.values[i] ?? 0}`).join(", ")}`}>
            {totals[i] === 0 ? (
              <div className="h-px bg-border" />
            ) : (
              stacks.map((s) => ((s.values[i] ?? 0) > 0 ? <div key={s.label} style={{ height: `${((s.values[i] ?? 0) / max) * 100}%`, background: s.color }} /> : null))
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{days[0]?.slice(5)}</span>
        <span>{days[Math.floor(days.length / 2)]?.slice(5)}</span>
        <span>{days.at(-1)?.slice(5)}</span>
      </div>
    </div>
  );
}

export function TrendTab({ stats, events }: { stats: DayCount[]; events: TrendEvent[] }) {
  if (stats.length === 0 && events.length === 0) {
    return <EmptyState icon={<TrendingUp className="h-5 w-5" />} title="No trend data yet" hint="Daily mention counts and sentiment build up as checks run. A spike alert needs a few days of history to compare against." />;
  }
  const days = lastDays();
  const mentions = new Map(stats.map((s) => [s.day, s.mention_count]));
  const stories = events.filter((e) => e.kind === "story");

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-5">
        <div>
          <h3 className="font-semibold text-foreground">Mentions per day</h3>
          <p className="text-xs text-muted-foreground">Coverage of relevant stories over the last 30 days. A day far above the usual level triggers a spike alert.</p>
        </div>
        <Bars days={days} label="Mentions per day" stacks={[{ color: "var(--accent-blue)", label: "Mentions", values: days.map((d) => mentions.get(d) ?? 0) }]} />
      </Card>
      <Card className="space-y-3 p-5">
        <div>
          <h3 className="font-semibold text-foreground">Sentiment of new stories</h3>
          <p className="text-xs text-muted-foreground">New relevant stories per day, by sentiment toward what you are watching.</p>
        </div>
        <Bars
          days={days}
          label="New stories per day by sentiment"
          stacks={SENTIMENTS.map((s) => ({ color: s.color, label: s.label, values: days.map((d) => stories.filter((e) => e.sentiment === s.key && e.first_seen_at.slice(0, 10) === d).length) }))}
        />
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {SENTIMENTS.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} /> {s.label}
            </span>
          ))}
        </div>
      </Card>
    </div>
  );
}
