"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, CornerDownRight } from "lucide-react";
import { addDays, daysFrom, sortTickets, taskSpan, ticketKey, timeBar, treeRows, type BoardTicket } from "@growth-os/shared";
import { Button } from "@/components/ui/Button";
import { TypeDot } from "./parts";
import { shortDate } from "./dates";
import { groupTickets, type Group } from "./TicketList";
import type { BoardProject, Person } from "./types";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ZOOM = { weeks: { name: "Weeks", days: 42, px: 30, step: 14 }, months: { name: "Months", days: 126, px: 10, step: 42 } } as const;
type Zoom = keyof typeof ZOOM;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

interface Props {
  tickets: BoardTicket[];
  person: (id: string | null) => Person | undefined;
  projects: BoardProject[];
  group: Group;
  percent: Map<string, number>;
  today: string;
  onOpen: (n: number) => void;
}

/** A bar for each task from the day work starts to the day it is due. */
export function TaskTimeline({ tickets, person, projects, group, percent, today, onOpen }: Props) {
  const [zoom, setZoom] = useState<Zoom>("weeks");
  // A week of the past on a wide screen; on a phone, little enough that today is in view.
  const start = () => addDays(today, window.innerWidth < 640 ? -1 : -7);
  const [from, setFrom] = useState(start);
  const { days, px, step } = ZOOM[zoom];
  const all = Array.from({ length: days }, (_, i) => addDays(from, i));
  const width = days * px;
  const dated = sortTickets(tickets.filter((t) => taskSpan(t)), [], () => null).sort((a, b) => taskSpan(a)!.from.localeCompare(taskSpan(b)!.from));
  const undated = tickets.filter((t) => !taskSpan(t));
  const groups = groupTickets(dated, group, person, projects);

  const months: { label: string; span: number }[] = [];
  for (const d of all) {
    const label = `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
    if (months.at(-1)?.label === label) months.at(-1)!.span += 1;
    else months.push({ label, span: 1 });
  }
  const todayAt = daysFrom(from, today);
  const side = "sticky left-0 z-10 w-[150px] shrink-0 border-r border-border/60 bg-[var(--bg-card)] sm:w-[260px]";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button type="button" variant="ghost" aria-label="Earlier" onClick={() => setFrom((d) => addDays(d, -step))} className="!px-2"><ChevronLeft className="h-4 w-4" /></Button>
        <Button type="button" variant="ghost" onClick={() => setFrom(start())} className="!px-3 text-xs">Today</Button>
        <Button type="button" variant="ghost" aria-label="Later" onClick={() => setFrom((d) => addDays(d, step))} className="!px-2"><ChevronRight className="h-4 w-4" /></Button>
        <span className="font-semibold text-foreground">{shortDate(from)} – {shortDate(all.at(-1)!)}</span>
        <div className="ml-auto flex rounded-xl bg-[var(--fill-tertiary)] p-0.5" role="group" aria-label="Zoom">
          {(Object.keys(ZOOM) as Zoom[]).map((z) => (
            <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)} className={`rounded-lg px-2.5 py-1.5 font-medium ${zoom === z ? "bg-[var(--fill-secondary)] text-foreground" : "text-muted-foreground"}`}>{ZOOM[z].name}</button>
          ))}
        </div>
      </div>

      {dated.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/60 py-16 text-center text-sm text-muted-foreground">No task here has a date yet. Open one and give it a start or due date.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/60">
          <div className="w-max min-w-full">
            <div className="flex border-b border-border/60 text-[11px] text-muted-foreground">
              <div className={`${side} flex items-end px-3 py-1.5 font-semibold uppercase tracking-wide`}>Task</div>
              <div style={{ width }}>
                <div className="flex">
                  {months.map((m) => <div key={m.label} className="truncate border-r border-border/40 px-1.5 py-1 font-semibold text-foreground" style={{ width: m.span * px }}>{m.span * px > 60 ? m.label : ""}</div>)}
                </div>
                <div className="relative h-5">
                  {all.map((d, i) => (zoom === "weeks" || weekday(d) === 1) && (
                    <span key={d} className={`absolute top-0 text-center text-[10px] tabular-nums ${d === today ? "font-bold text-[var(--accent-green)]" : ""}`} style={{ left: i * px, width: zoom === "weeks" ? px : 7 * px }}>{Number(d.slice(8))}</span>
                  ))}
                </div>
              </div>
            </div>

            {groups.map(({ name, members }) => (
              <div key={name || "all"} role="group" aria-label={name || "Tasks"}>
                {group !== "none" && (
                  <div className="flex border-b border-border/40 bg-[var(--fill-tertiary)]/60">
                    <div className={`${side} truncate px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground`}>{name} ({members.length})</div>
                  </div>
                )}
                {treeRows(members).map(({ ticket: t, depth }) => {
                  const span = taskSpan(t)!;
                  const bar = timeBar(span, from, days);
                  const late = t.status !== "done" && t.dueDate !== null && t.dueDate < today;
                  const done = percent.get(t.id) ?? 0;
                  const when = span.from === span.to ? shortDate(span.from) : `${shortDate(span.from)} – ${shortDate(span.to)}`;
                  const about = `${ticketKey(t.number)} ${t.title}, ${when}, ${done}% done${late ? ", overdue" : ""}, ${person(t.assigneeId)?.name ?? "nobody"}`;
                  return (
                    <div key={t.id} className="flex border-b border-border/40 last:border-b-0">
                      <button type="button" onClick={() => onOpen(t.number)} className={`${side} flex items-center gap-1.5 px-3 py-1.5 text-left text-[13px] text-foreground hover:bg-[var(--fill-tertiary)]`}>
                        {depth === 1 && <CornerDownRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                        <TypeDot type={t.type} />
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{ticketKey(t.number)}</span>
                        <span className="truncate">{t.title}</span>
                      </button>
                      <div className="relative h-9" style={{ width }}>
                        {zoom === "weeks" && all.map((d, i) => (weekday(d) === 0 || weekday(d) === 6) && <span key={d} aria-hidden className="absolute inset-y-0 bg-[var(--fill-tertiary)]" style={{ left: i * px, width: px }} />)}
                        {todayAt >= 0 && todayAt < days && <span aria-hidden className="absolute inset-y-0 w-px bg-[var(--accent-green)]" style={{ left: todayAt * px + px / 2 }} />}
                        {typeof bar === "string" ? (
                          <span className={`absolute top-1/2 -translate-y-1/2 px-1.5 text-[10px] text-muted-foreground ${bar === "before" ? "left-0" : "right-0"}`}>{bar === "before" ? `‹ ${when}` : `${when} ›`}</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={about}
                            title={about}
                            onClick={() => onOpen(t.number)}
                            className={`absolute top-1/2 h-4 -translate-y-1/2 overflow-hidden border ${late ? "border-[var(--accent-orange)]" : "border-[var(--accent-blue)]"} ${t.status === "done" ? "opacity-50" : ""} ${bar.cutStart ? "rounded-l-none" : "rounded-l-md"} ${bar.cutEnd ? "rounded-r-none" : "rounded-r-md"}`}
                            style={{ left: bar.left * px, width: Math.max(8, bar.width * px), background: `color-mix(in srgb, var(${late ? "--accent-orange" : "--accent-blue"}) 40%, transparent)` }}
                          >
                            <span aria-hidden className="block h-full bg-[var(--accent-green)]" style={{ width: `${done}%` }} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {undated.length > 0 && (
        <div className="panel !p-3">
          <h3 className="mb-2 text-xs font-semibold text-muted-foreground">No dates yet ({undated.length})</h3>
          <ul className="flex flex-wrap gap-1.5">
            {undated.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => onOpen(t.number)} className="flex max-w-[260px] items-center gap-1.5 rounded-lg border border-border/60 px-2 py-1 text-xs text-foreground hover:bg-[var(--fill-tertiary)]">
                  <span className="shrink-0 tabular-nums text-muted-foreground">{ticketKey(t.number)}</span><span className="truncate">{t.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
