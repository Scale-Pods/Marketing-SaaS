"use client";

import { useState } from "react";
import { CalendarDays, LayoutGrid, List } from "lucide-react";
import { clsx } from "clsx";
import type { CalendarItem } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { PlatformBadge } from "@/components/ui/PlatformBadge";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY = 86_400_000;

/** Days are handled as UTC midnights of the stored YYYY-MM-DD, so no time zone can shift a post to another day. */
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Whole weeks covering every dated item (at most ten weeks, so one stray date cannot draw a year). */
function grid(dates: string[]): number[][] {
  const times = dates.map(at).filter((t) => !Number.isNaN(t));
  if (times.length === 0) return [];
  const first = Math.min(...times);
  const start = first - new Date(first).getUTCDay() * DAY;
  const last = Math.min(Math.max(...times), start + 69 * DAY);
  const end = last + (6 - new Date(last).getUTCDay()) * DAY;
  const weeks: number[][] = [];
  for (let w = start; w <= end; w += 7 * DAY) weeks.push(Array.from({ length: 7 }, (_, i) => w + i * DAY));
  return weeks;
}

export function CalendarPanel({ items, onSelect }: { items: CalendarItem[]; onSelect: (index: number) => void }) {
  const [view, setView] = useState<"table" | "month">("table");

  if (items.length === 0) return <p className="text-sm text-muted-foreground">No calendar items yet. Use Regenerate to create them.</p>;

  const weeks = grid(items.map((i) => i.scheduled_date ?? "").filter(Boolean));
  const toggle = (v: "table" | "month", label: string, Icon: typeof List) => (
    <button
      type="button"
      aria-pressed={view === v}
      onClick={() => setView(v)}
      className={clsx("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold", view === v ? "bg-primary text-ctaText" : "bg-fill-secondary text-foreground")}
    >
      <Icon className="h-3 w-3" /> {label}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-1.5">
        {toggle("table", "Table", List)}
        {toggle("month", "Month", LayoutGrid)}
      </div>
      {view === "table" || weeks.length === 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                {["Date", "Platform", "Type", "Post", "Pillar"].map((h) => (
                  <th key={h} className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i} className="border-t border-border/50 align-top">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{it.scheduled_date ?? "Any day"}</td>
                  <td className="px-3 py-2">
                    <PlatformBadge platform={it.platform.toLowerCase()} />
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone="grey">{it.content_type}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => onSelect(i)} className="text-left font-medium text-foreground hover:text-primary">
                      {it.title}
                    </button>
                    {it.hook && <p className="text-xs text-muted-foreground">{it.hook}</p>}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{it.pillar}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>
            {weeks.map((week) => (
              <div key={week[0]} className="mt-1 grid grid-cols-7 gap-1">
                {week.map((day) => (
                  <div key={day} className="panel min-h-[88px] !p-1.5">
                    <div className="mb-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                      <CalendarDays className="h-2.5 w-2.5" /> {key(day).slice(5)}
                    </div>
                    {items.map((it, i) =>
                      it.scheduled_date === key(day) ? (
                        <button key={i} type="button" onClick={() => onSelect(i)} className="mb-1 block w-full truncate rounded-md bg-primary/15 px-1.5 py-1 text-left text-[11px] text-foreground hover:bg-primary/30" title={`${it.platform}: ${it.title}`}>
                          {it.title}
                        </button>
                      ) : null,
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
