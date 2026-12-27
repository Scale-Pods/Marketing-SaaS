"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { KanbanSquare, List, Plus, Search, X } from "lucide-react";
import {
  BOARD_FILTERS_EMPTY, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES, dueInfo, filterTickets, positionBetween, resolutionOf, ticketKey, ticketStatusName,
  type BoardFilters, type BoardTicket, type TicketStatus,
} from "@growth-os/shared";
import { moveTicketAction } from "@/app/(app)/board/actions";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { Avatar, Priority, TypeDot } from "./parts";
import { CreateTicketModal } from "./CreateTicketModal";
import { SendBackModal } from "./SendBackModal";
import { TicketModal } from "./TicketModal";
import type { BoardLevel, BoardProject, Person, TicketDetail } from "./types";

interface BoardViewProps {
  tickets: BoardTicket[];
  people: Person[];
  brands: { id: string; name: string }[];
  teams: { id: string; name: string; memberIds: string[] }[];
  projects: BoardProject[];
  /** Set on a project's own page: its tasks only, and new ones go into it. */
  projectId?: string;
  activeBrandId: string | null;
  meId: string;
  level: BoardLevel;
  detail: TicketDetail | null;
  /** The address names a task that is not there. */
  missing: boolean;
  /** Only the most recently changed tasks are shown. */
  full: boolean;
}

const GROUPS = { none: "Nothing", status: "Column", assignee: "Assignee", reporter: "Reporter", priority: "Priority", type: "Type" } as const;
type Group = keyof typeof GROUPS;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The same on the server and in the browser. */
export const shortDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const localToday = () => new Date().toLocaleDateString("en-CA");

export function BoardView({ tickets, people, brands, teams, projects, projectId, activeBrandId, meId, level, detail, missing, full }: BoardViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [, startTransition] = useTransition();
  const [shown, setShown] = useState(tickets);
  useEffect(() => setShown(tickets), [tickets]);
  const [view, setView] = useState<"board" | "list">("board");
  const [filters, setFilters] = useState<BoardFilters>(BOARD_FILTERS_EMPTY);
  const [group, setGroup] = useState<Group>("none");
  const [teamId, setTeamId] = useState("");
  const [creating, setCreating] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TicketStatus | null>(null);
  const [sendingBack, setSendingBack] = useState<{ ticket: BoardTicket; status: TicketStatus; position: number | null } | null>(null);
  // "Today" is the reader's own day, so due dates are worded in the browser.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    setToday(localToday());
    try {
      if (window.localStorage.getItem("board-view") === "list") setView("list");
    } catch {
      /* storage can be switched off */
    }
  }, []);
  const choose = (v: "board" | "list") => {
    setView(v);
    try {
      window.localStorage.setItem("board-view", v);
    } catch {
      /* storage can be switched off */
    }
  };

  const wanted = Number(useSearchParams().get("ticket")) || null;
  const base = projectId ? `/projects/${projectId}` : "/board";
  const open = (n: number) => router.push(`${base}?ticket=${n}`, { scroll: false });
  const close = () => router.push(base, { scroll: false });
  useEffect(() => {
    if (!missing) return;
    notify("That task is not here. It may have been deleted.", "error");
    router.replace(base, { scroll: false });
  }, [missing]);

  const person = (id: string | null) => people.find((p) => p.userId === id);
  const workers = people.filter((p) => p.level >= 2);
  const canChange = (t: BoardTicket) => level === "full" || (level === "edit" && [t.reporterId, t.assigneeId, t.reviewerId].includes(meId));
  // A team’s tasks are those given to someone in it.
  const visible = useMemo(() => {
    const found = filterTickets(shown, filters, new Date());
    const team = teams.find((t) => t.id === teamId);
    return team ? found.filter((t) => t.assigneeId !== null && team.memberIds.includes(t.assigneeId)) : found;
  }, [shown, filters, teams, teamId]);
  const set = <K extends keyof BoardFilters>(key: K, value: BoardFilters[K]) => setFilters((f) => ({ ...f, [key]: value }));
  const filtering = teamId !== "" || JSON.stringify(filters) !== JSON.stringify(BOARD_FILTERS_EMPTY);

  /** Move a card. It moves at once and goes back if the move is refused. */
  function move(ticket: BoardTicket, status: TicketStatus, position: number | null, note?: string) {
    const decides = level === "full" || ticket.reviewerId === meId;
    // Sending work back needs a reason, so it is asked for first.
    if (note === undefined && ticket.status === "in_review" && status !== "in_review" && status !== "done" && ticket.assigneeId !== meId && decides) {
      return setSendingBack({ ticket, status, position });
    }
    if (status === ticket.status && position === null) return;
    const before = shown;
    setShown(shown.map((t) => (t.id === ticket.id ? { ...t, status, position: position ?? Math.max(0, ...shown.filter((x) => x.status === status).map((x) => x.position)) + 1000 } : t)));
    startTransition(async () => {
      const res = await moveTicketAction({ ticketId: ticket.id, status, position, ...(note ? { note } : {}) });
      setSendingBack(null);
      if (!res.ok) {
        setShown(before);
        return notify(res.error.message, "error");
      }
      router.refresh();
    });
  }

  /** Dropped on a column (at its end) or on a card (just above it). */
  function drop(status: TicketStatus, above?: BoardTicket) {
    const ticket = shown.find((t) => t.id === dragId);
    setDragId(null);
    setOver(null);
    if (!ticket || ticket.id === above?.id) return;
    if (!above) {
      if (ticket.status !== status) move(ticket, status, null);
      return;
    }
    const column = shown.filter((t) => t.status === status && t.id !== ticket.id).sort((a, b) => a.position - b.position);
    const at = column.findIndex((t) => t.id === above.id);
    move(ticket, status, positionBetween(column[at - 1]?.position ?? null, above.position));
  }

  // The list first: it shows a move at once. A task of another brand is only in the details.
  const selected = wanted ? (shown.find((t) => t.number === wanted) ?? (detail?.ticket.number === wanted ? detail.ticket : undefined)) : undefined;
  const select = "input !w-auto !py-1.5 !text-xs";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Search tasks" className="input !py-1.5 !pl-9 !text-sm" placeholder="Search tasks" value={filters.search} onChange={(e) => set("search", e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Show one person's tasks">
          {workers.map((p) => {
            const on = filters.assigneeId === p.userId;
            return (
              <button key={p.userId} type="button" aria-pressed={on} title={p.name} aria-label={p.name} onClick={() => set("assigneeId", on ? "" : p.userId)} className={`rounded-full p-0.5 transition-opacity ${on ? "ring-2 ring-[var(--accent-green)]" : "opacity-70 hover:opacity-100"}`}>
                <Avatar person={p} size={28} />
              </button>
            );
          })}
        </div>
        <button type="button" aria-pressed={filters.assigneeId === meId} onClick={() => set("assigneeId", filters.assigneeId === meId ? "" : meId)} className={`rounded-full border px-3 py-1.5 text-xs font-medium ${filters.assigneeId === meId ? "border-[var(--accent-green)] bg-[var(--fill-secondary)] text-foreground" : "border-border text-muted-foreground"}`}>
          Assigned to me
        </button>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-xl bg-[var(--fill-tertiary)] p-0.5">
            {([["board", "Board", KanbanSquare], ["list", "List", List]] as const).map(([id, name, Icon]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => choose(id)} className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ${view === id ? "bg-[var(--fill-secondary)] text-foreground" : "text-muted-foreground"}`}>
                <Icon className="h-3.5 w-3.5" />{name}
              </button>
            ))}
          </div>
          {level !== "view" && (
            <Button type="button" onClick={() => setCreating(true)} className="min-h-[36px] !px-3.5 text-xs"><Plus className="h-4 w-4" />New task</Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select aria-label="Reporter" className={select} value={filters.reporterId} onChange={(e) => set("reporterId", e.target.value)}>
          <option value="">Any reporter</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
        {!projectId && projects.length > 0 && (
          <select aria-label="Project" className={select} value={filters.projectId} onChange={(e) => set("projectId", e.target.value)}>
            <option value="">Any project</option>
            <option value="none">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {teams.length > 0 && (
          <select aria-label="Team" className={select} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Any team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <select aria-label="Priority" className={select} value={filters.priority} onChange={(e) => set("priority", e.target.value as BoardFilters["priority"])}>
          <option value="">Any priority</option>
          {Object.entries(TICKET_PRIORITIES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Type" className={select} value={filters.type} onChange={(e) => set("type", e.target.value as BoardFilters["type"])}>
          <option value="">Any type</option>
          {Object.entries(TICKET_TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Which date" className={select} value={filters.dateField} onChange={(e) => set("dateField", e.target.value as BoardFilters["dateField"])}>
          <option value="created">Created</option>
          <option value="due">Due</option>
        </select>
        <select aria-label="When" className={select} value={filters.range} onChange={(e) => set("range", e.target.value as BoardFilters["range"])}>
          <option value="all">Any time</option>
          <option value="7">{filters.dateField === "due" ? "Within 7 days" : "Last 7 days"}</option>
          <option value="30">{filters.dateField === "due" ? "Within 30 days" : "Last 30 days"}</option>
          <option value="custom">Between two dates</option>
        </select>
        {filters.range === "custom" && (
          <>
            <input type="date" aria-label="From" className={select} value={filters.from} onChange={(e) => set("from", e.target.value)} />
            <span className="text-muted-foreground">to</span>
            <input type="date" aria-label="To" className={select} value={filters.to} onChange={(e) => set("to", e.target.value)} />
          </>
        )}
        {view === "list" && (
          <label className="flex items-center gap-1.5 text-muted-foreground">
            Group by
            <select className={select} value={group} onChange={(e) => setGroup(e.target.value as Group)}>
              {Object.entries(GROUPS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        )}
        {filtering && (
          <button type="button" onClick={() => { setFilters(BOARD_FILTERS_EMPTY); setTeamId(""); }} className="inline-flex items-center gap-1 font-semibold text-muted-foreground hover:text-foreground">
            <X className="h-3.5 w-3.5" />Clear
          </button>
        )}
        <span className="ml-auto text-muted-foreground">{visible.length === shown.length ? `${shown.length} task${shown.length === 1 ? "" : "s"}` : `${visible.length} of ${shown.length} tasks`}</span>
      </div>
      {full && <p role="note" className="panel !p-3 text-xs text-muted-foreground">Showing the {shown.length} tasks changed most recently.</p>}

      {view === "board" ? (
        /* All columns fit a wide screen; on a narrow one they keep a readable width and scroll sideways. */
        <div className="grid auto-cols-[minmax(200px,1fr)] grid-flow-col gap-2 overflow-x-auto pb-3 xl:auto-cols-[minmax(0,1fr)]">
          {TICKET_STATUSES.map((column) => {
            const cards = visible.filter((t) => t.status === column.id).sort((a, b) => a.position - b.position);
            return (
              <section
                key={column.id}
                aria-label={column.name}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  setOver(column.id);
                }}
                onDragLeave={() => setOver((c) => (c === column.id ? null : c))}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(column.id);
                }}
                className={`flex min-h-[220px] min-w-0 flex-col rounded-xl border bg-[var(--fill-tertiary)]/40 ${over === column.id ? "border-dashed border-[var(--accent-green)]" : "border-border/60"}`}
              >
                <h2 className="flex items-center justify-between px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <span className="truncate">{column.name}</span>
                  <span className="tabular-nums">{cards.length}</span>
                </h2>
                <ul className="flex-1 space-y-1.5 overflow-y-auto px-1.5 pb-1.5" style={{ maxHeight: "calc(100vh - 260px)" }}>
                  {cards.map((t) => {
                    const due = today && t.status !== "done" ? dueInfo(t.dueDate, today) : null;
                    const movable = canChange(t);
                    return (
                      <li
                        key={t.id}
                        draggable={movable}
                        onDragStart={(e) => {
                          setDragId(t.id);
                          e.dataTransfer.setData("text/plain", t.id);
                        }}
                        onDragEnd={() => {
                          setDragId(null);
                          setOver(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          drop(column.id, t);
                        }}
                      >
                        <button type="button" onClick={() => open(t.number)} className={`card w-full !p-2.5 text-left transition-opacity ${dragId === t.id ? "opacity-40" : "hover:opacity-90"} ${movable ? "cursor-grab" : ""}`}>
                          <span className="line-clamp-3 block text-[13px] leading-snug text-foreground">{t.title}</span>
                          {t.rejectionNote && t.status !== "done" && <span className="mt-1.5 block"><Badge tone="orange">Sent back</Badge></span>}
                          {t.dueDate && (
                            <span className={`mt-1.5 block text-[11px] ${due?.urgent ? "text-[var(--accent-orange)]" : "text-muted-foreground"}`}>{due ? due.label : shortDate(t.dueDate)}</span>
                          )}
                          <span className="mt-2 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground"><TypeDot type={t.type} />{ticketKey(t.number)}</span>
                            <span className="flex items-center gap-1.5">
                              <Priority value={t.priority} />
                              <Avatar person={person(t.assigneeId)} size={20} />
                              <span className="sr-only">{person(t.assigneeId)?.name ?? "Nobody"}</span>
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {cards.length === 0 && <li className="rounded-lg border border-dashed border-border/60 py-6 text-center text-[11px] text-muted-foreground">{over === column.id ? "Drop here" : "Nothing here"}</li>}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <TicketList tickets={visible} person={person} group={group} today={today} onOpen={open} />
      )}

      {creating && (
        <CreateTicketModal
          people={workers}
          brands={brands}
          projects={projects}
          projectId={projectId}
          activeBrandId={activeBrandId}
          meId={meId}
          canAssignOthers={level === "full"}
          onClose={() => setCreating(false)}
          onCreated={(n) => {
            setCreating(false);
            router.refresh();
            if (n) notify(`${ticketKey(n)} created.`, "success");
          }}
        />
      )}
      {selected && (
        <TicketModal
          key={selected.id}
          ticket={selected}
          detail={detail?.ticket.id === selected.id ? detail : null}
          people={people}
          brands={brands}
          projects={projects}
          meId={meId}
          level={level}
          onClose={close}
          onMove={(status) => move(selected, status, null)}
        />
      )}
      {sendingBack && (
        <SendBackModal
          who={person(sendingBack.ticket.assigneeId)?.name ?? null}
          to={ticketStatusName(sendingBack.status)}
          onClose={() => setSendingBack(null)}
          onSend={(note) => move(sendingBack.ticket, sendingBack.status, sendingBack.position, note)}
        />
      )}
    </div>
  );
}

function TicketList({ tickets, person, group, today, onOpen }: { tickets: BoardTicket[]; person: (id: string | null) => Person | undefined; group: Group; today: string | null; onOpen: (n: number) => void }) {
  const label = (t: BoardTicket) =>
    group === "status" ? ticketStatusName(t.status)
    : group === "assignee" ? person(t.assigneeId)?.name ?? "Nobody"
    : group === "reporter" ? person(t.reporterId)?.name ?? "Unknown"
    : group === "priority" ? TICKET_PRIORITIES[t.priority]
    : group === "type" ? TICKET_TYPES[t.type]
    : "";
  // Columns, priorities and types read in their own order; people alphabetically.
  const fixed: string[] | null = group === "status" ? TICKET_STATUSES.map((s) => s.name) : group === "priority" ? Object.values(TICKET_PRIORITIES) : group === "type" ? Object.values(TICKET_TYPES) : null;
  const sorted = [...tickets].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const names = [...new Set(sorted.map(label))].sort((a, b) => (fixed ? fixed.indexOf(a) - fixed.indexOf(b) : a.localeCompare(b)));

  if (tickets.length === 0) return <p className="rounded-xl border border-dashed border-border/60 py-16 text-center text-sm text-muted-foreground">No tasks here.</p>;
  const heads = ["Task", "Assignee", "Reporter", "Priority", "Column", "Outcome", "Created", "Updated", "Due"];
  return (
    <div className="overflow-x-auto rounded-xl border border-border/60">
      <table className="w-full min-w-[900px] text-left text-sm">
        <thead className="bg-[var(--fill-tertiary)] text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>{heads.map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr>
        </thead>
        {names.map((name) => (
          <tbody key={name || "all"} className="divide-y divide-border/40 border-t border-border/40">
            {group !== "none" && (
              <tr>
                <th colSpan={heads.length} scope="rowgroup" className="bg-[var(--fill-tertiary)]/60 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {name} ({sorted.filter((t) => label(t) === name).length})
                </th>
              </tr>
            )}
            {sorted.filter((t) => label(t) === name).map((t) => {
              const due = today && t.status !== "done" ? dueInfo(t.dueDate, today) : null;
              const outcome = resolutionOf(t);
              return (
                <tr key={t.id} onClick={() => onOpen(t.number)} className="cursor-pointer hover:bg-[var(--fill-tertiary)]/40">
                  <td className="max-w-[320px] px-3 py-2">
                    <button type="button" className="flex w-full items-center gap-2 text-left text-foreground">
                      <TypeDot type={t.type} />
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{ticketKey(t.number)}</span>
                      <span className="truncate">{t.title}</span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-foreground"><span className="flex items-center gap-1.5"><Avatar person={person(t.assigneeId)} size={18} />{person(t.assigneeId)?.name ?? "Nobody"}</span></td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{person(t.reporterId)?.name ?? "–"}</td>
                  <td className="px-3 py-2"><Priority value={t.priority} label /></td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{ticketStatusName(t.status)}</td>
                  <td className="px-3 py-2"><Badge tone={outcome === "Done" ? "green" : outcome === "Sent back" ? "orange" : "grey"}>{outcome}</Badge></td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{shortDate(t.createdAt)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs tabular-nums text-muted-foreground">{shortDate(t.updatedAt)}</td>
                  <td className={`whitespace-nowrap px-3 py-2 text-xs tabular-nums ${due?.urgent ? "text-[var(--accent-orange)]" : "text-muted-foreground"}`}>{t.dueDate ? due?.label ?? shortDate(t.dueDate) : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
