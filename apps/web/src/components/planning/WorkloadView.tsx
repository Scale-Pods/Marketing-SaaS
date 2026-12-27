"use client";

import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { OVERLOAD_LATE, WEEK_HOURS, formatDuration, teamLoad, type BoardTicket, type PersonLoad } from "@growth-os/shared";
import { Badge } from "@/components/ui/Badge";
import { Avatar } from "@/components/board/parts";
import { localToday } from "@/components/board/dates";
import type { Person } from "@/components/board/types";
import { TaskLines } from "./TaskLines";

const PERIODS = [7, 30, 90] as const;
const localDay = (moment: string) => new Date(moment).toLocaleDateString("en-CA");
const hours = (minutes: number) => (minutes ? formatDuration(minutes) : "–");
const rate = (onTime: number, dated: number) => (dated ? `${Math.round((onTime / dated) * 100)}%` : "–");
const byDue = (a: BoardTicket, b: BoardTicket) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.number - b.number;

interface Props {
  /** Unfinished tasks, then those finished recently. */
  tickets: BoardTicket[];
  time: { userId: string | null; minutes: number; day: string }[];
  people: Person[];
  teams: { id: string; name: string; memberIds: string[] }[];
}

/** Who is carrying what, and how each person has delivered. */
export function WorkloadView({ tickets, time, people, teams }: Props) {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [teamId, setTeamId] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  if (!today) return <div className="card h-64 animate-pulse" aria-label="Loading" />;

  const load = teamLoad(tickets, time, people.filter((p) => p.level >= 2).map((p) => p.userId), today, days, localDay);
  const team = teams.find((t) => t.id === teamId);
  const person = (id: string) => people.find((p) => p.userId === id);
  const name = (id: string) => person(id)?.name ?? "Someone who has left";
  const rows = load.people.filter((p) => !team || team.memberIds.includes(p.userId)).sort((a, b) => b.open - a.open || name(a.userId).localeCompare(name(b.userId)));
  const sum = (of: (p: PersonLoad) => number) => rows.reduce((n, p) => n + of(p), 0) + (team ? 0 : of(load.unassigned));
  const openOf = (userId: string) => tickets.filter((t) => t.status !== "done" && (t.assigneeId ?? "") === userId).sort(byDue);
  const stats = [
    { label: "Open tasks", value: sum((p) => p.open) },
    { label: "Overdue", value: sum((p) => p.late), warn: sum((p) => p.late) > 0 },
    { label: "Due within 7 days", value: sum((p) => p.week) },
    { label: `Done on time, last ${days} days`, value: rate(sum((p) => p.onTime), sum((p) => p.dated)) },
  ];
  const heads = ["Person", "Open", "Overdue", "Today", "Within 7 days", "Work left", "This week", "Time logged", "Done", "On time"];
  const cell = "whitespace-nowrap px-3 py-2.5 tabular-nums";

  const row = (p: PersonLoad, label: React.ReactNode, key: string) => (
    <Fragment key={key}>
      <tr className="border-t border-border/40">
        <th scope="row" className="px-3 py-2.5 text-left font-normal">
          <button type="button" aria-expanded={shown === p.userId} disabled={p.open === 0} onClick={() => setShown(shown === p.userId ? null : p.userId)} className="flex items-center gap-2 text-left text-foreground disabled:cursor-default">
            <span className="w-3.5 shrink-0 text-muted-foreground">{p.open > 0 && (shown === p.userId ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />)}</span>
            {label}
          </button>
        </th>
        <td className={`${cell} font-semibold text-foreground`}>{p.open}</td>
        <td className={`${cell} ${p.late ? "font-semibold text-[var(--accent-orange)]" : "text-muted-foreground"}`}>{p.late}</td>
        <td className={`${cell} text-muted-foreground`}>{p.today}</td>
        <td className={`${cell} text-muted-foreground`}>{p.week}</td>
        <td className={`${cell} text-muted-foreground`}>{hours(p.leftMinutes)}</td>
        <td className="px-3 py-2.5">
          {p.userId && (
            <span className="flex items-center gap-2" title={`${hours(p.weekMinutes)} of work left that is overdue or due within 7 days, against ${WEEK_HOURS}h`}>
              <span aria-hidden className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--fill-secondary)]">
                <span className={`block h-full ${p.weekMinutes > WEEK_HOURS * 60 ? "bg-[var(--accent-orange)]" : "bg-[var(--accent-green)]"}`} style={{ width: `${Math.min(100, (p.weekMinutes / (WEEK_HOURS * 60)) * 100)}%` }} />
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">{hours(p.weekMinutes)}</span>
            </span>
          )}
        </td>
        <td className={`${cell} text-muted-foreground`}>{p.userId ? hours(p.loggedMinutes) : ""}</td>
        <td className={`${cell} text-muted-foreground`}>{p.userId ? p.done : ""}</td>
        <td className={`${cell} text-muted-foreground`}>{p.userId ? rate(p.onTime, p.dated) : ""}</td>
      </tr>
      {shown === p.userId && p.open > 0 && (
        <tr>
          <td colSpan={heads.length} className="bg-[var(--fill-tertiary)] px-3 py-2">
            {/* Stays in view while the wide table is scrolled. */}
            <div className="sticky left-3 max-w-[min(720px,calc(100vw-4rem))]"><TaskLines tickets={openOf(p.userId)} today={today} /></div>
          </td>
        </tr>
      )}
    </Fragment>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select aria-label="Period" className="input !w-auto !py-1.5 !text-xs" value={days} onChange={(e) => setDays(Number(e.target.value) as (typeof PERIODS)[number])}>
          {PERIODS.map((n) => <option key={n} value={n}>Last {n} days</option>)}
        </select>
        {teams.length > 0 && (
          <select aria-label="Team" className="input !w-auto !py-1.5 !text-xs" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Everyone</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="card flex flex-col-reverse !p-4">
            <dt className="text-xs text-muted-foreground">{s.label}</dt>
            <dd className={`text-2xl font-bold tabular-nums ${s.warn ? "text-[var(--accent-orange)]" : "text-foreground"}`}>{s.value}</dd>
          </div>
        ))}
      </dl>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/60 py-16 text-center text-sm text-muted-foreground">Nobody to show here.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="bg-[var(--fill-tertiary)] text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>{heads.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((p) => row(p, (
                <>
                  <Avatar person={person(p.userId)} size={24} />
                  <span>{name(p.userId)}</span>
                  {p.overloaded ? <span className="rounded-full border border-[var(--accent-orange)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-orange)]">{p.overloaded}</span> : p.open === 0 ? <Badge tone="green">Free</Badge> : null}
                </>
              ), p.userId))}
              {!team && load.unassigned.open > 0 && row(load.unassigned, <span className="text-muted-foreground">Not given to anyone</span>, "nobody")}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Counts tasks from every brand. Work left is each task's estimate less the time logged. Someone is marked overloaded with {OVERLOAD_LATE} or more overdue tasks, or more than {WEEK_HOURS}h of work due within 7 days.
      </p>
    </div>
  );
}
