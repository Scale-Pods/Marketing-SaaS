"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, GanttChart, KanbanSquare, List, Plus, Search, X } from "lucide-react";
import {
  BOARD_FILTERS_EMPTY, TICKET_PRIORITIES, TICKET_SORTS, TICKET_STATUSES, TICKET_TYPES, dueInfo, filterTickets, formatDuration, movedDates, percentByTask, positionBetween,
  ticketKey, ticketStatusName, type BoardFilters, type BoardLayout, type BoardTicket, type BoardViewSettings, type SavedBoardView, type TicketSort, type TicketStatus,
} from "@growth-os/shared";
import { moveTicketAction, updateTicketAction } from "@/app/(app)/board/actions";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { Avatar, Priority, TypeDot } from "./parts";
import { CreateTicketModal } from "./CreateTicketModal";
import { SendBackModal } from "./SendBackModal";
import { TicketModal } from "./TicketModal";
import { MultiSelect } from "./MultiSelect";
import { SavedViews } from "./SavedViews";
import { GROUPS, TicketList, type Group } from "./TicketList";
import { localToday, shortDate } from "./dates";
import { TaskTimeline } from "./TaskTimeline";
import { TaskCalendar } from "./TaskCalendar";
import type { BoardLevel, BoardProject, Person, TicketDetail } from "./types";

const VIEWS: [BoardLayout, string, typeof List][] = [["board", "Board", KanbanSquare], ["list", "List", List], ["timeline", "Timeline", GanttChart], ["calendar", "Calendar", CalendarDays]];
type View = BoardLayout;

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
  /** The person's own saved views. Left out where the Board shows one project only. */
  savedViews?: SavedBoardView[];
}

export function BoardView({ tickets, people, brands, teams, projects, projectId, activeBrandId, meId, level, detail, missing, full, savedViews }: BoardViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [, startTransition] = useTransition();
  const [shown, setShown] = useState(tickets);
  useEffect(() => setShown(tickets), [tickets]);
  const [view, setView] = useState<View>("board");
  const [filters, setFilters] = useState<BoardFilters>(BOARD_FILTERS_EMPTY);
  const [group, setGroup] = useState<Group>("none");
  const [sorts, setSorts] = useState<TicketSort[]>(["updated"]);
  const [teamId, setTeamId] = useState("");
  // Open when set; a day chosen on the calendar fills the due date.
  const [creating, setCreating] = useState<{ due?: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TicketStatus | null>(null);
  const [sendingBack, setSendingBack] = useState<{ ticket: BoardTicket; status: TicketStatus; position: number | null } | null>(null);
  // "Today" is the reader's own day, so due dates are worded in the browser.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    setToday(localToday());
    try {
      const kept = VIEWS.find(([id]) => id === window.localStorage.getItem("board-view"));
      if (kept) setView(kept[0]);
      const order = JSON.parse(window.localStorage.getItem("board-order") ?? "null") as { group?: string; sorts?: string[] } | null;
      if (order?.group && order.group in GROUPS) setGroup(order.group as Group);
      const chosen = (order?.sorts ?? []).filter((k): k is TicketSort => k in TICKET_SORTS).slice(0, 3);
      if (chosen.length) setSorts(chosen);
    } catch {
      /* storage can be switched off */
    }
  }, []);
  const choose = (v: View) => {
    setView(v);
    try {
      window.localStorage.setItem("board-view", v);
    } catch {
      /* storage can be switched off */
    }
  };

  /** How the list is grouped and ordered is remembered on this device. */
  const arrange = (nextGroup: Group, nextSorts: TicketSort[]) => {
    setGroup(nextGroup);
    setSorts(nextSorts);
    try {
      window.localStorage.setItem("board-order", JSON.stringify({ group: nextGroup, sorts: nextSorts }));
    } catch {
      /* storage can be switched off */
    }
  };
  /** Choosing for one place drops what came after it if that is now a repeat. */
  const sortBy = (place: number, key: TicketSort | "") => {
    const next = sorts.slice(0, place);
    if (key) next.push(key, ...sorts.slice(place + 1).filter((k) => k !== key && !next.includes(k)));
    arrange(group, next);
  };

  /** A saved view sets everything it remembers; what is done after that is not saved unless asked for. */
  const apply = (v: BoardViewSettings) => {
    choose(v.layout);
    arrange(v.group, v.sorts);
    setFilters(v.filters);
    setTeamId(v.teamId);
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
  const percent = useMemo(() => percentByTask(shown), [shown]);
  const numbers = useMemo(() => new Map(shown.map((t) => [t.id, t.number])), [shown]);
  const parts = useMemo(() => {
    const of = new Map<string, { done: number; total: number }>();
    for (const t of shown) if (t.parentId) of.set(t.parentId, { total: (of.get(t.parentId)?.total ?? 0) + 1, done: (of.get(t.parentId)?.done ?? 0) + (t.status === "done" ? 1 : 0) });
    return of;
  }, [shown]);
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

  /** Dragged to another day on the calendar. It moves at once and goes back if that is refused. */
  function reschedule(ticket: BoardTicket, day: string) {
    const dates = movedDates(ticket, day);
    const before = shown;
    setShown(shown.map((t) => (t.id === ticket.id ? { ...t, ...dates } : t)));
    startTransition(async () => {
      const res = await updateTicketAction({ ticketId: ticket.id, changes: dates });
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
  const mine = filters.assigneeIds.length === 1 && filters.assigneeIds[0] === meId;
  const named = (o: Record<string, string>) => Object.entries(o).map(([id, name]) => ({ id, name }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Search tasks" className="input !py-1.5 !pl-9 !text-sm" placeholder="Search tasks" value={filters.search} onChange={(e) => set("search", e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Show one person's tasks">
          {workers.map((p) => {
            const on = filters.assigneeIds.includes(p.userId);
            return (
              <button key={p.userId} type="button" aria-pressed={on} title={p.name} aria-label={p.name} onClick={() => set("assigneeIds", on ? filters.assigneeIds.filter((x) => x !== p.userId) : [...filters.assigneeIds, p.userId])} className={`rounded-full p-0.5 transition-opacity ${on ? "ring-2 ring-[var(--accent-green)]" : "opacity-70 hover:opacity-100"}`}>
                <Avatar person={p} size={28} />
              </button>
            );
          })}
        </div>
        <button type="button" aria-pressed={mine} onClick={() => set("assigneeIds", mine ? [] : [meId])} className={`rounded-full border px-3 py-1.5 text-xs font-medium ${mine ? "border-[var(--accent-green)] bg-[var(--fill-secondary)] text-foreground" : "border-border text-muted-foreground"}`}>
          Assigned to me
        </button>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-xl bg-[var(--fill-tertiary)] p-0.5">
            {VIEWS.map(([id, name, Icon]) => (
              <button key={id} type="button" aria-pressed={view === id} aria-label={name} onClick={() => choose(id)} className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ${view === id ? "bg-[var(--fill-secondary)] text-foreground" : "text-muted-foreground"}`}>
                <Icon className="h-3.5 w-3.5" /><span className="hidden sm:inline">{name}</span>
              </button>
            ))}
          </div>
          {level !== "view" && (
            <Button type="button" onClick={() => setCreating({})} className="min-h-[36px] !px-3.5 text-xs"><Plus className="h-4 w-4" />New task</Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {savedViews && <SavedViews views={savedViews} current={{ layout: view, filters, group, sorts, teamId }} onApply={apply} />}
        <MultiSelect label="Column" options={TICKET_STATUSES.map((c) => ({ id: c.id, name: c.name }))} value={filters.statuses} onChange={(v) => set("statuses", v as BoardFilters["statuses"])} />
        <MultiSelect label="Priority" options={named(TICKET_PRIORITIES)} value={filters.priorities} onChange={(v) => set("priorities", v as BoardFilters["priorities"])} />
        <MultiSelect label="Type" options={named(TICKET_TYPES)} value={filters.types} onChange={(v) => set("types", v as BoardFilters["types"])} />
        {!projectId && projects.length > 0 && (
          <MultiSelect label="Project" options={[{ id: "none", name: "No project" }, ...projects.map((p) => ({ id: p.id, name: p.name }))]} value={filters.projectIds} onChange={(v) => set("projectIds", v)} />
        )}
        <MultiSelect label="Reporter" options={people.map((p) => ({ id: p.userId, name: p.name }))} value={filters.reporterIds} onChange={(v) => set("reporterIds", v)} />
        {teams.length > 0 && (
          <select aria-label="Team" className={select} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">Any team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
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
        {filtering && (
          <button type="button" onClick={() => { setFilters(BOARD_FILTERS_EMPTY); setTeamId(""); }} className="inline-flex items-center gap-1 font-semibold text-muted-foreground hover:text-foreground">
            <X className="h-3.5 w-3.5" />Clear
          </button>
        )}
        <span className="ml-auto text-muted-foreground">{visible.length === shown.length ? `${shown.length} task${shown.length === 1 ? "" : "s"}` : `${visible.length} of ${shown.length} tasks`}</span>
      </div>
      {(view === "list" || view === "timeline") && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <label className="flex items-center gap-1.5">
            Group by
            <select className={select} value={group} onChange={(e) => arrange(e.target.value as Group, sorts)}>
              {Object.entries(GROUPS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {view === "list" && [0, 1, 2].filter((place) => place <= sorts.length).map((place) => (
            <label key={place} className="flex items-center gap-1.5">
              {place === 0 ? "Sort by" : "then by"}
              <select aria-label={place === 0 ? "Sort by" : `Then by ${place}`} className={select} value={sorts[place] ?? ""} onChange={(e) => sortBy(place, e.target.value as TicketSort | "")}>
                {(place > 0 || !sorts[0]) && <option value="">Nothing more</option>}
                {Object.entries(TICKET_SORTS).filter(([id]) => !sorts.slice(0, place).includes(id as TicketSort)).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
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
                    const own = parts.get(t.id);
                    const done = percent.get(t.id) ?? 0;
                    const under = t.parentId ? numbers.get(t.parentId) : undefined;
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
                          {under !== undefined && <span className="mb-1 block text-[11px] tabular-nums text-muted-foreground">↳ part of {ticketKey(under)}</span>}
                          <span className="line-clamp-3 block text-[13px] leading-snug text-foreground">{t.title}</span>
                          {t.rejectionNote && t.status !== "done" && <span className="mt-1.5 block"><Badge tone="orange">Sent back</Badge></span>}
                          {t.deliveredAt && <span className="mt-1.5 block"><Badge tone="green">Delivered</Badge></span>}
                          {t.dueDate && (
                            <span className={`mt-1.5 block text-[11px] ${due?.urgent ? "text-[var(--accent-orange)]" : "text-muted-foreground"}`}>{due ? due.label : shortDate(t.dueDate)}</span>
                          )}
                          {t.status !== "done" && (own || done > 0 || t.loggedMinutes > 0 || t.estimateMinutes) && (
                            <span className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] tabular-nums text-muted-foreground">
                              {own && <span>{own.done}/{own.total} subtasks</span>}
                              {done > 0 && <span>{done}%</span>}
                              {(t.loggedMinutes > 0 || t.estimateMinutes) && <span>{formatDuration(t.loggedMinutes)}{t.estimateMinutes ? ` / ${formatDuration(t.estimateMinutes)}` : ""}</span>}
                            </span>
                          )}
                          {t.status !== "done" && done > 0 && (
                            <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--fill-secondary)]"><span className="block h-full bg-[var(--accent-green)]" style={{ width: `${done}%` }} /></span>
                          )}
                          <span className="mt-2 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground"><TypeDot type={t.type} />{ticketKey(t.number)}{t.clientState === "awaiting" ? <Badge tone="blue">With client</Badge> : t.clientState === "changes" ? <Badge tone="orange">Client changes</Badge> : t.clientState === "approved" ? <Badge>Client approved</Badge> : t.fromClient ? <Badge tone="grey">From client</Badge> : null}</span>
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
      ) : view === "timeline" ? (
        today && <TaskTimeline tickets={visible} person={person} projects={projects} group={group} percent={percent} today={today} onOpen={open} />
      ) : view === "calendar" ? (
        today && <TaskCalendar tickets={visible} today={today} canChange={canChange} onAdd={level !== "view" ? (due) => setCreating({ due }) : undefined} onMove={reschedule} onOpen={open} />
      ) : (
        <TicketList tickets={visible} person={person} projects={projects} group={group} sorts={sorts} percent={percent} numbers={numbers} today={today} onOpen={open} />
      )}

      {creating && (
        <CreateTicketModal
          people={workers}
          brands={brands}
          projects={projects}
          projectId={projectId}
          due={creating.due}
          activeBrandId={activeBrandId}
          meId={meId}
          canAssignOthers={level === "full"}
          onClose={() => setCreating(null)}
          onCreated={(n) => {
            setCreating(null);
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
          tickets={shown}
          onOpen={open}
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
