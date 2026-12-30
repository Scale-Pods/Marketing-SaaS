"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, CornerDownRight } from "lucide-react";
import {
  TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES, dueInfo, formatDuration, resolutionOf, sortTickets, ticketKey, ticketStatusName, treeRows,
  type BoardTicket, type TicketSort,
} from "@growth-os/shared";
import type { BoardGroup } from "@growth-os/shared";
import { Badge } from "@/components/ui/Badge";
import { Avatar, Priority, TypeDot } from "./parts";
import { shortDate } from "./dates";
import type { BoardProject, Person } from "./types";

export const GROUPS: Record<BoardGroup, string> = { none: "Nothing", status: "Column", project: "Project", assignee: "Assignee", reporter: "Reporter", priority: "Priority", type: "Type" };
export type Group = BoardGroup;

interface Props {
  tickets: BoardTicket[];
  person: (id: string | null) => Person | undefined;
  projects: BoardProject[];
  group: Group;
  sorts: TicketSort[];
  /** How far along each task is, by id. */
  percent: Map<string, number>;
  /** Every task's number by id, so a subtask can name its parent even when a filter hides it. */
  numbers: Map<string, number>;
  today: string | null;
  onOpen: (n: number) => void;
}

/** Tasks under the headings chosen, keeping the order they came in. */
export function groupTickets(tickets: BoardTicket[], group: Group, person: (id: string | null) => Person | undefined, projects: BoardProject[]) {
  const label = (t: BoardTicket) =>
    group === "status" ? ticketStatusName(t.status)
    : group === "project" ? projects.find((p) => p.id === t.projectId)?.name ?? "No project"
    : group === "assignee" ? person(t.assigneeId)?.name ?? "Nobody"
    : group === "reporter" ? person(t.reporterId)?.name ?? "Unknown"
    : group === "priority" ? TICKET_PRIORITIES[t.priority]
    : group === "type" ? TICKET_TYPES[t.type]
    : "";
  // Columns, priorities and types read in their own order; people and projects alphabetically.
  const fixed: string[] | null = group === "status" ? TICKET_STATUSES.map((s) => s.name) : group === "priority" ? Object.values(TICKET_PRIORITIES) : group === "type" ? Object.values(TICKET_TYPES) : null;
  const names = [...new Set(tickets.map(label))].sort((a, b) => (fixed ? fixed.indexOf(a) - fixed.indexOf(b) : a.localeCompare(b)));
  return names.map((name) => ({ name, members: tickets.filter((t) => label(t) === name) }));
}

/** The table view: grouped, ordered, and with subtasks tucked under their parent. */
export function TicketList({ tickets, person, projects, group, sorts, percent, numbers, today, onOpen }: Props) {
  const [closed, setClosed] = useState<string[]>([]);
  const sorted = sortTickets(tickets, sorts, (id) => person(id)?.name ?? null);
  const groups = groupTickets(sorted, group, person, projects);

  if (tickets.length === 0) return <p className="rounded-xl border border-dashed border-border/60 py-16 text-center text-sm text-muted-foreground">No tasks here.</p>;
  const heads = ["Task", "Assignee", "Priority", "Column", "Done", "Time", "Due", "Outcome", "Reporter", "Created", "Updated"];
  return (
    <div className="overflow-x-auto rounded-xl border border-border/60">
      <table className="w-full min-w-[1080px] text-left text-sm">
        <thead className="bg-[var(--fill-tertiary)] text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>{heads.map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
        </thead>
        {groups.map(({ name, members }) => {
          const rows = treeRows(members);
          return (
            <tbody key={name || "all"} className="divide-y divide-border/40 border-t border-border/40">
              {group !== "none" && (
                <tr>
                  <th colSpan={heads.length} scope="rowgroup" className="bg-[var(--fill-tertiary)]/60 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {name} ({members.length})
                  </th>
                </tr>
              )}
              {rows.map(({ ticket: t, depth, children }) => {
                if (depth === 1 && closed.includes(t.parentId!)) return null;
                const due = today && t.status !== "done" ? dueInfo(t.dueDate, today) : null;
                const outcome = resolutionOf(t);
                const open = !closed.includes(t.id);
                const under = depth === 0 && t.parentId ? numbers.get(t.parentId) : undefined;
                return (
                  <tr key={t.id} onClick={() => onOpen(t.number)} className="cursor-pointer hover:bg-[var(--fill-tertiary)]/40">
                    <td className="max-w-[340px] px-3 py-2">
                      <div className={`flex items-center gap-1.5 ${depth === 1 ? "pl-6" : ""}`}>
                        {children > 0 ? (
                          <button
                            type="button"
                            aria-expanded={open}
                            aria-label={`${open ? "Hide" : "Show"} the subtasks of ${ticketKey(t.number)}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setClosed((c) => (open ? [...c, t.id] : c.filter((x) => x !== t.id)));
                            }}
                            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                          >
                            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                        ) : depth === 1 ? (
                          <CornerDownRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <span aria-hidden className="w-[18px] shrink-0" />
                        )}
                        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left text-foreground">
                          <TypeDot type={t.type} />
                          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{ticketKey(t.number)}</span>
                          <span className="truncate">{t.title}</span>
                          {under !== undefined && <span className="shrink-0 text-[11px] text-muted-foreground">part of {ticketKey(under)}</span>}
                        </button>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-foreground"><span className="flex items-center gap-1.5"><Avatar person={person(t.assigneeId)} size={18} />{person(t.assigneeId)?.name ?? "Nobody"}</span></td>
                    <td className="px-3 py-2"><Priority value={t.priority} label /></td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{ticketStatusName(t.status)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{percent.get(t.id) ?? 0}%</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">
                      {t.loggedMinutes || t.estimateMinutes ? `${formatDuration(t.loggedMinutes)}${t.estimateMinutes ? ` / ${formatDuration(t.estimateMinutes)}` : ""}` : "–"}
                    </td>
                    <td className={`whitespace-nowrap px-3 py-2 text-xs tabular-nums ${due?.urgent ? "text-[var(--accent-orange)]" : "text-muted-foreground"}`}>{t.dueDate ? due?.label ?? shortDate(t.dueDate) : "–"}</td>
                    <td className="px-3 py-2"><Badge tone={outcome === "Done" ? "green" : outcome === "Sent back" ? "orange" : "grey"}>{outcome}</Badge></td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{person(t.reporterId)?.name ?? "–"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{shortDate(t.createdAt)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{shortDate(t.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
