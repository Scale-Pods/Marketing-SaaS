import Link from "next/link";
import { dueInfo, ticketKey, ticketStatusName, type BoardTicket } from "@growth-os/shared";
import { TypeDot } from "@/components/board/parts";
import { shortDate } from "@/components/board/dates";

/** A short list of tasks, each opening on the Board. */
export function TaskLines({ tickets, today, who }: { tickets: BoardTicket[]; today: string; who?: (id: string | null) => string }) {
  return (
    <ul className="divide-y divide-border/40">
      {tickets.map((t) => {
        const due = dueInfo(t.dueDate, today);
        return (
          <li key={t.id}>
            <Link href={`/board?ticket=${t.number}`} className="flex items-center gap-2 px-2 py-1.5 text-xs text-foreground hover:bg-[var(--fill-tertiary)]">
              <TypeDot type={t.type} />
              <span className="shrink-0 tabular-nums text-muted-foreground">{ticketKey(t.number)}</span>
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              {who && <span className="hidden shrink-0 text-muted-foreground sm:inline">{who(t.assigneeId)}</span>}
              <span className="hidden shrink-0 text-muted-foreground md:inline">{ticketStatusName(t.status)}</span>
              <span className={`w-20 shrink-0 text-right tabular-nums ${due?.late ? "text-[var(--accent-orange)]" : "text-muted-foreground"}`}>{t.dueDate ? due?.label ?? shortDate(t.dueDate) : "No date"}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
