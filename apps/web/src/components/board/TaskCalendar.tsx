"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { TICKET_PRIORITIES, addMonths, monthWeeks, ticketKey, type BoardTicket } from "@growth-os/shared";
import { Button } from "@/components/ui/Button";
import { TypeDot } from "./parts";
import { shortDate } from "./dates";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SHOWN = 3;

interface Props {
  tickets: BoardTicket[];
  today: string;
  canChange: (t: BoardTicket) => boolean;
  /** Unset for someone who may only look. */
  onAdd?: (day: string) => void;
  onMove: (ticket: BoardTicket, day: string) => void;
  onOpen: (n: number) => void;
}

/** A month of tasks, each on the day it is due. */
export function TaskCalendar({ tickets, today, canChange, onAdd, onMove, onOpen }: Props) {
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [whole, setWhole] = useState<string[]>([]);
  const urgency = Object.keys(TICKET_PRIORITIES);
  const on = new Map<string, BoardTicket[]>();
  for (const t of [...tickets].sort((a, b) => urgency.indexOf(a.priority) - urgency.indexOf(b.priority) || a.number - b.number)) {
    if (t.dueDate) on.set(t.dueDate, [...(on.get(t.dueDate) ?? []), t]);
  }
  const undated = tickets.filter((t) => !t.dueDate).length;
  const weeks = monthWeeks(month);
  const title = `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

  const chip = (t: BoardTicket) => {
    const late = t.status !== "done" && t.dueDate! < today;
    return (
      <button
        key={t.id}
        type="button"
        draggable={canChange(t)}
        onDragStart={(e) => {
          setDragId(t.id);
          e.dataTransfer.setData("text/plain", t.id);
        }}
        onDragEnd={() => {
          setDragId(null);
          setOver(null);
        }}
        onClick={() => onOpen(t.number)}
        title={`${ticketKey(t.number)} ${t.title}${late ? ", overdue" : ""}`}
        className={`flex w-full min-w-0 items-center gap-1 rounded-md border px-1.5 py-1 text-left text-[11px] ${late ? "border-[var(--accent-orange)]" : "border-border/60"} ${t.status === "done" ? "text-muted-foreground line-through" : "text-foreground"} bg-[var(--fill-tertiary)] hover:bg-[var(--fill-secondary)]`}
      >
        <TypeDot type={t.type} />
        <span className="shrink-0 tabular-nums text-muted-foreground">{ticketKey(t.number)}</span>
        <span className="truncate">{t.title}</span>
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button type="button" variant="ghost" aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))} className="!px-2"><ChevronLeft className="h-4 w-4" /></Button>
        <Button type="button" variant="ghost" onClick={() => setMonth(today.slice(0, 7))} className="!px-3 text-xs">Today</Button>
        <Button type="button" variant="ghost" aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))} className="!px-2"><ChevronRight className="h-4 w-4" /></Button>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {undated > 0 && <span className="ml-auto text-muted-foreground">{undated} task{undated === 1 ? " has" : "s have"} no due date</span>}
      </div>

      {/* A grid on a wide screen; on a phone, the days that have something, one under another. */}
      <div className="hidden overflow-hidden rounded-xl border border-border/60 sm:block">
        <div className="grid grid-cols-7 bg-[var(--fill-tertiary)] text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {DAYS.map((d) => <div key={d} className="px-2 py-1.5">{d}</div>)}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} className="grid grid-cols-7 border-t border-border/60">
            {week.map((day) => {
              const list = on.get(day) ?? [];
              const all = whole.includes(day);
              const outside = day.slice(0, 7) !== month;
              return (
                <div
                  key={day}
                  role="group"
                  aria-label={shortDate(day)}
                  onDragOver={(e) => {
                    if (!dragId) return;
                    e.preventDefault();
                    setOver(day);
                  }}
                  onDragLeave={() => setOver((d) => (d === day ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    const t = tickets.find((x) => x.id === dragId);
                    setDragId(null);
                    setOver(null);
                    if (t && t.dueDate !== day) onMove(t, day);
                  }}
                  className={`group min-h-[104px] min-w-0 space-y-1 border-r border-border/40 p-1 last:border-r-0 ${outside ? "bg-[var(--fill-tertiary)]" : ""} ${over === day ? "outline-dashed outline-1 -outline-offset-2 outline-[var(--accent-green)]" : ""}`}
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span className={`text-[11px] tabular-nums ${day === today ? "rounded-full bg-[var(--accent-green)] px-1.5 font-bold text-black" : outside ? "text-muted-foreground/60" : "text-muted-foreground"}`}>{Number(day.slice(8))}</span>
                    {onAdd && (
                      <button type="button" aria-label={`New task due ${shortDate(day)}`} onClick={() => onAdd(day)} className="rounded p-0.5 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100">
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {(all ? list : list.slice(0, SHOWN)).map(chip)}
                  {list.length > SHOWN && (
                    <button type="button" onClick={() => setWhole((w) => (all ? w.filter((d) => d !== day) : [...w, day]))} className="px-1.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground">
                      {all ? "Show fewer" : `+${list.length - SHOWN} more`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <ul className="space-y-2 sm:hidden">
        {weeks.flat().filter((d) => d.slice(0, 7) === month && on.has(d)).map((day) => (
          <li key={day} className="panel space-y-1 !p-2.5">
            <h4 className={`text-xs font-semibold ${day === today ? "text-[var(--accent-green)]" : "text-muted-foreground"}`}>{shortDate(day)}{day === today ? " · Today" : ""}</h4>
            {on.get(day)!.map(chip)}
          </li>
        ))}
        {!weeks.flat().some((d) => d.slice(0, 7) === month && on.has(d)) && <li className="rounded-xl border border-dashed border-border/60 py-10 text-center text-sm text-muted-foreground">Nothing is due this month.</li>}
      </ul>
    </div>
  );
}
