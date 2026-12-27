"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Circle, Trash2 } from "lucide-react";
import { formatDuration, parseDuration, taskPercent, ticketKey, ticketStatusName, type BoardTicket } from "@growth-os/shared";
import { createTicketAction, logTimeAction, removeTimeAction } from "@/app/(app)/board/actions";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { Avatar } from "./parts";
import { localToday, shortDate } from "./dates";
import type { Person, TicketDetail } from "./types";

const button = "min-h-[36px] !px-3 text-xs";

/** A task's pieces, and a line to add one. */
export function Subtasks({ ticket, subtasks, people, canAdd, onOpen }: { ticket: BoardTicket; subtasks: BoardTicket[]; people: Person[]; canAdd: boolean; onOpen: (n: number) => void }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  if (subtasks.length === 0 && !canAdd) return null;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      // It starts like its parent, with nobody on it yet. The same person checks it, if they still work on the board.
      const reviewer = people.some((p) => p.userId === ticket.reviewerId && p.level >= 2) ? ticket.reviewerId : null;
      const res = await createTicketAction({
        title, description: "", type: ticket.type, priority: ticket.priority, status: "backlog", brandId: ticket.brandId, assigneeId: null,
        reviewerId: reviewer, dueDate: null, projectId: ticket.projectId, parentId: ticket.id,
      });
      if (!res.ok) return notify(res.error.message, "error");
      setTitle("");
      router.refresh();
    });
  };

  return (
    <section aria-label="Subtasks" className="space-y-2">
      <h3 className="text-xs font-semibold text-foreground">
        Subtasks{subtasks.length > 0 && <span className="font-normal text-muted-foreground"> · {subtasks.filter((s) => s.status === "done").length} of {subtasks.length} done</span>}
      </h3>
      {subtasks.length > 0 && (
        <ul className="divide-y divide-border/40 rounded-xl border border-border/60">
          {subtasks.map((s) => {
            const who = people.find((p) => p.userId === s.assigneeId);
            return (
              <li key={s.id}>
                <button type="button" onClick={() => onOpen(s.number)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--fill-tertiary)]/60">
                  {s.status === "done" ? <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-[var(--accent-green)]" /> : <Circle aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{ticketKey(s.number)}</span>
                  <span className="min-w-0 flex-1 truncate text-foreground">{s.title}</span>
                  <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{ticketStatusName(s.status)}</span>
                  <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{taskPercent(s, [])}%</span>
                  <Avatar person={who} size={18} />
                  <span className="sr-only">{who?.name ?? "Nobody"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && (
        <form className="flex gap-2" onSubmit={add}>
          <input aria-label="New subtask" className="input flex-1 !py-1.5 !text-xs" maxLength={200} placeholder="Add a subtask" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Button type="submit" variant="ghost" loading={isPending} disabled={!title.trim()} className={button}>Add</Button>
        </form>
      )}
    </section>
  );
}

/** Time spent on a task: each person logs their own. */
export function TimeLog({ ticketId, entries, people, meId, canAdd, manage }: { ticketId: string; entries: TicketDetail["time"]; people: Person[]; meId: string; canAdd: boolean; manage: boolean }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [spent, setSpent] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // "Today" is the reader's own day.
  useEffect(() => setDay(localToday()), []);

  const log = (e: React.FormEvent) => {
    e.preventDefault();
    const minutes = parseDuration(spent);
    if (!minutes) return setError("Write the time like 2h, 45m or 1h 30m.");
    setError(null);
    startTransition(async () => {
      const res = await logTimeAction({ ticketId, minutes, day, note });
      if (!res.ok) return setError(res.error.message);
      setSpent("");
      setNote("");
      router.refresh();
    });
  };
  const remove = (entryId: string) =>
    startTransition(async () => {
      const res = await removeTimeAction({ entryId });
      if (!res.ok) return notify(res.error.message, "error");
      router.refresh();
    });

  return (
    <div className="space-y-3">
      {entries.length === 0 && <p className="text-sm text-muted-foreground">No time logged yet.</p>}
      <ul className="space-y-2">
        {entries.map((t) => {
          const who = people.find((p) => p.userId === t.userId);
          return (
            <li key={t.id} className="flex items-center gap-2.5 text-sm">
              <Avatar person={who} size={22} />
              <p className="min-w-0 flex-1">
                <strong className="text-foreground">{formatDuration(t.minutes)}</strong>
                <span className="text-muted-foreground"> · {who?.name ?? "Someone"} · {shortDate(t.day)}</span>
                {t.note && <span className="block break-words text-xs text-muted-foreground">{t.note}</span>}
              </p>
              {canAdd && (manage || t.userId === meId) && (
                <button type="button" aria-label={`Remove ${formatDuration(t.minutes)} on ${shortDate(t.day)}`} disabled={isPending} onClick={() => remove(t.id)} className="rounded p-1 text-muted-foreground hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {canAdd && (
        <form className="space-y-2 border-t border-border/60 pt-3" onSubmit={log}>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Time spent" className="input !w-28 !py-1.5 !text-xs" placeholder="e.g. 1h 30m" value={spent} onChange={(e) => setSpent(e.target.value)} />
            <input type="date" aria-label="Day" className="input !w-auto !py-1.5 !text-xs" required value={day} onChange={(e) => setDay(e.target.value)} />
            <input aria-label="Note" className="input min-w-[160px] flex-1 !py-1.5 !text-xs" maxLength={200} placeholder="What on (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" variant="ghost" loading={isPending} disabled={!spent.trim() || !day} className={button}>Log time</Button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
      )}
    </div>
  );
}
