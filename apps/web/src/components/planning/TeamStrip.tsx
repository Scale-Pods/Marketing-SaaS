"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DEADLINE_BUCKETS, deadlineBuckets, teamLoad, type BoardTicket, type DeadlineBucket } from "@growth-os/shared";
import { localToday } from "@/components/board/dates";
import type { Person } from "@/components/board/types";
import { TaskLines } from "./TaskLines";

/** The team's deadlines on the Dashboard, and who has too much. */
export function TeamStrip({ tickets, people }: { tickets: BoardTicket[]; people: Person[] }) {
  // "Today" is the reader's own day.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);
  const [open, setOpen] = useState<DeadlineBucket | null>(null);
  const name = (id: string | null) => people.find((p) => p.userId === id)?.name ?? "Nobody";
  const buckets = today ? deadlineBuckets(tickets, today) : null;
  const busy = today ? teamLoad(tickets, [], people.filter((p) => p.level >= 2).map((p) => p.userId), today, 1, () => today).people.filter((p) => p.overloaded) : [];

  return (
    <section aria-label="Team deadlines" className="card !p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Team deadlines</h2>
        <Link href="/workload" className="text-xs font-semibold text-muted-foreground hover:text-foreground">Open Workload</Link>
      </div>
      {tickets.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open tasks. <Link href="/board" className="font-semibold text-foreground underline">Add one on the Board</Link>.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.keys(DEADLINE_BUCKETS) as DeadlineBucket[]).map((id) => {
              const count = buckets?.[id].length;
              return (
                <button key={id} type="button" disabled={!count} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)} className={`rounded-xl border p-3 text-left disabled:cursor-default ${open === id ? "border-[var(--accent-green)]" : "border-border/60"}`}>
                  <span className={`block text-2xl font-bold tabular-nums ${id === "late" && count ? "text-[var(--accent-orange)]" : "text-foreground"}`}>{count ?? "–"}</span>
                  <span className="text-xs text-muted-foreground">{DEADLINE_BUCKETS[id]}</span>
                </button>
              );
            })}
          </div>
          {today && open && buckets![open].length > 0 && (
            <div className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-border/60">
              <TaskLines tickets={buckets![open]} today={today} who={name} />
            </div>
          )}
          {today && (
            <p className="mt-3 text-xs text-muted-foreground">
              {busy.length === 0 ? "Nobody is overloaded." : <>Needs a hand: {busy.map((p) => `${name(p.userId)} (${p.overloaded})`).join(", ")}.</>}
            </p>
          )}
        </>
      )}
    </section>
  );
}
