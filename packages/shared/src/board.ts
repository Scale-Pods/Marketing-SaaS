import { z } from "zod";

/**
 * The team board. Who may do what is decided by the database (migration 20261225000047); this is only what the screens
 * and server actions share.
 */

export const TICKET_STATUSES = [
  { id: "backlog", name: "Backlog" },
  { id: "not_started", name: "Not Started" },
  { id: "in_progress", name: "In Progress" },
  { id: "selected", name: "Selected" },
  { id: "in_review", name: "In Review" },
  { id: "on_hold", name: "On Hold" },
  { id: "done", name: "Done" },
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number]["id"];
export const ticketStatusName = (id: string) => TICKET_STATUSES.find((s) => s.id === id)?.name ?? id;

export const TICKET_TYPES = { task: "Task", design: "Design", copy: "Copy", video: "Video", blog: "Blog", bug: "Bug" } as const;
export type TicketType = keyof typeof TICKET_TYPES;

/** Where a request came from. The values are the ones the database accepts. */
export const TICKET_SOURCES = { app: "Here in the app", whatsapp: "WhatsApp", email: "Email", call: "Phone call", meeting: "Meeting", other: "Somewhere else" } as const;
export type TicketSource = keyof typeof TICKET_SOURCES;

/** Suggestions only: any short text is accepted. */
export const TICKET_FORMATS = ["Post", "Carousel", "Story", "Reel", "Video", "Banner", "Blog", "Email"] as const;
export const TICKET_SIZES = ["1080x1080", "1080x1350", "1080x1920", "1200x628", "1920x1080"] as const;

/** Most urgent first. */
export const TICKET_PRIORITIES = { highest: "Highest", high: "High", medium: "Medium", low: "Low", lowest: "Lowest" } as const;
export type TicketPriority = keyof typeof TICKET_PRIORITIES;

export const ticketKey = (n: number) => `T-${n}`;

export interface BoardTicket {
  id: string;
  number: number;
  title: string;
  description: string;
  type: TicketType;
  priority: TicketPriority;
  status: TicketStatus;
  position: number;
  brandId: string | null;
  reporterId: string | null;
  assigneeId: string | null;
  reviewerId: string | null;
  /** When work on it is planned to begin; never after the due date. */
  startDate: string | null;
  dueDate: string | null;
  /** When it was accepted as done. */
  acceptedAt: string | null;
  /** When the finished work was handed over. */
  deliveredAt: string | null;
  /** The post in Creative Review this task is about. */
  contentItemId: string | null;
  rejectionNote: string | null;
  projectId: string | null;
  /** The brief: what is being made, at what size, and where the request came from. */
  format: string | null;
  size: string | null;
  source: string | null;
  /** Set on a subtask. One level only. */
  parentId: string | null;
  /** Client View: what the client was asked or said, and whether they sent this request. */
  clientState?: "awaiting" | "changes" | "approved" | null;
  fromClient?: boolean;
  estimateMinutes: number | null;
  /** The total of its time entries. */
  loggedMinutes: number;
  /** 0 to 100, as last said. See taskPercent for what is shown. */
  progress: number;
  createdAt: string;
  updatedAt: string;
}

/** A place between two cards, so that a move writes one row. */
export function positionBetween(before: number | null, after: number | null): number {
  if (before !== null && after !== null) return (before + after) / 2;
  if (before !== null) return before + 1000;
  return after !== null ? after - 1000 : 1000;
}

export function resolutionOf(t: { status: TicketStatus; rejectionNote: string | null }): "Done" | "Sent back" | "Open" {
  if (t.status === "done") return "Done";
  return t.rejectionNote ? "Sent back" : "Open";
}

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `today` and `due` are calendar days, such as 2026-12-25. */
export function dueInfo(due: string | null, today: string): { days: number; label: string; urgent: boolean; late: boolean } | null {
  if (!due) return null;
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  const d = new Date(`${due}T00:00:00Z`);
  const label = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 0 ? `${-days} day${days === -1 ? "" : "s"} late` : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return { days, label, urgent: days <= 2, late: days < 0 };
}

export interface BoardFilters {
  search: string;
  // Several of one kind widen the list; different kinds narrow it. Empty means everything.
  /** People, or "none" for nobody. */
  assigneeIds: string[];
  reporterIds: string[];
  priorities: TicketPriority[];
  types: TicketType[];
  statuses: TicketStatus[];
  /** Projects, or "none" for tasks outside one. */
  projectIds: string[];
  dateField: "created" | "due";
  range: "all" | "7" | "30" | "custom";
  from: string;
  to: string;
}
export const BOARD_FILTERS_EMPTY: BoardFilters = {
  search: "", assigneeIds: [], reporterIds: [], priorities: [], types: [], statuses: [], projectIds: [], dateField: "created", range: "all", from: "", to: "",
};

export function filterTickets<T extends BoardTicket>(tickets: T[], f: BoardFilters, now: Date): T[] {
  const q = f.search.trim().toLowerCase();
  const day = (d: Date) => d.toISOString().slice(0, 10);
  // "Last 7 days" of creation looks back; of due dates it looks both ways, so what is late or coming up shows.
  const back = f.range === "7" || f.range === "30" ? day(new Date(now.getTime() - Number(f.range) * DAY)) : f.range === "custom" ? f.from : "";
  const ahead = f.range === "custom" ? f.to : f.dateField === "due" && (f.range === "7" || f.range === "30") ? day(new Date(now.getTime() + Number(f.range) * DAY)) : "";
  const among = (chosen: readonly string[], value: string | null) => chosen.length === 0 || chosen.includes(value ?? "none");
  return tickets.filter((t) => {
    if (!among(f.assigneeIds, t.assigneeId) || !among(f.reporterIds, t.reporterId) || !among(f.projectIds, t.projectId)) return false;
    if (!among(f.priorities, t.priority) || !among(f.types, t.type) || !among(f.statuses, t.status)) return false;
    if (back || ahead) {
      const when = f.dateField === "due" ? t.dueDate : t.createdAt.slice(0, 10);
      if (!when || (back && when < back) || (ahead && when > ahead)) return false;
    }
    return !q || ticketKey(t.number).toLowerCase() === q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  });
}

// ---- how far along, and how long ----

/** A finished task is 100; one with subtasks is their average; otherwise what was last said. */
export function taskPercent(t: Pick<BoardTicket, "status" | "progress">, subtasks: readonly Pick<BoardTicket, "status" | "progress">[]): number {
  if (t.status === "done") return 100;
  if (subtasks.length === 0) return t.progress;
  return Math.round(subtasks.reduce((sum, s) => sum + (s.status === "done" ? 100 : s.progress), 0) / subtasks.length);
}

export function percentByTask(tickets: readonly Pick<BoardTicket, "id" | "parentId" | "status" | "progress">[]): Map<string, number> {
  const children = new Map<string, Pick<BoardTicket, "status" | "progress">[]>();
  for (const t of tickets) if (t.parentId) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t]);
  return new Map(tickets.map((t) => [t.id, taskPercent(t, children.get(t.id) ?? [])]));
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

/** Time as people write it: "2" or "1.5" (hours), "1h 30m", "45m". Null when it is not understood. */
export function parseDuration(text: string): number | null {
  const s = text.trim().toLowerCase();
  const hours = /^(\d+(?:\.\d+)?)\s*(?:(?:h|hr|hrs|hour|hours)(?:\s*(\d+)\s*(?:m|min|mins|minutes)?)?)?$/.exec(s);
  const only = /^(\d+)\s*(?:m|min|mins|minute|minutes)$/.exec(s);
  const total = hours ? Math.round(Number(hours[1]) * 60) + Number(hours[2] ?? 0) : only ? Number(only[1]) : 0;
  return total > 0 ? total : null;
}

// ---- order, and subtasks under their parent ----

/** The ways a list can be ordered. Up to three are applied, in turn. */
export const TICKET_SORTS = {
  updated: "Recently changed",
  created: "Newest first",
  oldest: "Oldest first",
  due: "Due soonest",
  due_late: "Due latest",
  priority: "Most urgent",
  priority_low: "Least urgent",
  status: "Column",
  assignee: "Assignee A–Z",
  title: "Title A–Z",
  progress: "Least done",
  time: "Most time logged",
} as const;
export type TicketSort = keyof typeof TICKET_SORTS;

export function sortTickets<T extends BoardTicket>(tickets: readonly T[], sorts: TicketSort[], personName: (userId: string | null) => string | null): T[] {
  const percent = percentByTask(tickets);
  const urgency = Object.keys(TICKET_PRIORITIES);
  const column = TICKET_STATUSES.map((s) => s.id) as string[];
  const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
  // What has no date or nobody goes last, whichever way round the rest is.
  const blankLast = (a: string | null, b: string | null, way: 1 | -1) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : way * text(a, b));
  const by: Record<TicketSort, (a: T, b: T) => number> = {
    updated: (a, b) => text(b.updatedAt, a.updatedAt),
    created: (a, b) => text(b.createdAt, a.createdAt),
    oldest: (a, b) => text(a.createdAt, b.createdAt),
    due: (a, b) => blankLast(a.dueDate, b.dueDate, 1),
    due_late: (a, b) => blankLast(a.dueDate, b.dueDate, -1),
    priority: (a, b) => urgency.indexOf(a.priority) - urgency.indexOf(b.priority),
    priority_low: (a, b) => urgency.indexOf(b.priority) - urgency.indexOf(a.priority),
    status: (a, b) => column.indexOf(a.status) - column.indexOf(b.status),
    assignee: (a, b) => blankLast(personName(a.assigneeId), personName(b.assigneeId), 1),
    title: (a, b) => text(a.title, b.title),
    progress: (a, b) => (percent.get(a.id) ?? 0) - (percent.get(b.id) ?? 0),
    time: (a, b) => b.loggedMinutes - a.loggedMinutes,
  };
  return [...tickets].sort((a, b) => {
    for (const key of sorts) {
      const d = by[key](a, b);
      if (d) return d;
    }
    return a.number - b.number;
  });
}

/** Each subtask directly under its parent, when the parent is in the list; otherwise where it already was. */
export function treeRows<T extends Pick<BoardTicket, "id" | "parentId">>(tickets: readonly T[]): { ticket: T; depth: 0 | 1; children: number }[] {
  const ids = new Set(tickets.map((t) => t.id));
  const under = (t: T) => t.parentId !== null && ids.has(t.parentId);
  const children = new Map<string, T[]>();
  for (const t of tickets) if (under(t)) children.set(t.parentId!, [...(children.get(t.parentId!) ?? []), t]);
  return tickets.filter((t) => !under(t)).flatMap((t) => {
    const own = children.get(t.id) ?? [];
    return [{ ticket: t, depth: 0 as const, children: own.length }, ...own.map((c) => ({ ticket: c, depth: 1 as const, children: 0 }))];
  });
}

export interface Mentionable {
  userId: string;
  name: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Longest names first, so "Priya Verma" is not read as "Priya".
const mentionPattern = (people: Mentionable[]) =>
  people.length ? new RegExp(`(?<![\\w.])(@(?:${[...people].sort((a, b) => b.name.length - a.name.length).map((p) => escapeRe(p.name)).join("|")}))(?!\\w)`, "g") : null;

/** Read from the finished text, so what is sent always matches what the comment says. */
export function extractMentions(text: string, people: Mentionable[]): string[] {
  const pattern = mentionPattern(people);
  if (!pattern) return [];
  const names = new Set([...text.matchAll(pattern)].map((m) => m[1]!.slice(1)));
  return people.filter((p) => names.has(p.name)).map((p) => p.userId);
}

export function splitMentions(text: string, people: Mentionable[]): { text: string; mention: boolean }[] {
  const pattern = mentionPattern(people);
  if (!pattern) return [{ text, mention: false }];
  // With one capturing group, every second part is a mention.
  return text.split(pattern).map((part, i) => ({ text: part, mention: i % 2 === 1 })).filter((p) => p.text);
}

export function ticketActivityText(a: { action: string; detail: Record<string, unknown> }, name: (userId: string) => string): string {
  const d = a.detail;
  const who = (v: unknown) => (typeof v === "string" ? name(v) : "someone");
  switch (a.action) {
    case "created": return "created this task";
    case "assigned": return d.to ? `gave it to ${who(d.to)}` : `took it off ${who(d.from)}`;
    case "moved": return `moved it from ${ticketStatusName(String(d.from))} to ${ticketStatusName(String(d.to))}`;
    case "submitted": return "sent it to be checked";
    case "accepted": return "accepted it";
    case "sent_back": return `sent it back: “${String(d.note ?? "")}”`;
    case "edited": return "changed its details";
    case "version": return `added version ${String(d.number ?? "")}`;
    case "delivered": return "marked it as delivered";
    case "undelivered": return "took back the delivery";
    case "rule": return d.closed ? "marked it done with its main task (task rule)" : `added the subtask T-${String(d.made ?? "")} (task rule)`;
    case "client_sent": return `sent version ${String(d.number ?? "")} to the client`;
    case "client_approved": return "approved it (client)";
    case "client_changes": return `asked for changes (client): “${String(d.note ?? "")}”`;
    case "client_brief": return "sent this request (client)";
    default: return a.action;
  }
}

// ---- what the server accepts ----
const uuid = z.string().uuid();
const person = uuid.nullable();
const status = z.enum(TICKET_STATUSES.map((s) => s.id) as [TicketStatus, ...TicketStatus[]]);
const words = {
  title: z.string().trim().min(1, "Give the task a title.").max(200),
  description: z.string().trim().max(5000),
  type: z.enum(Object.keys(TICKET_TYPES) as [TicketType, ...TicketType[]]),
  priority: z.enum(Object.keys(TICKET_PRIORITIES) as [TicketPriority, ...TicketPriority[]]),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "That date is not valid.").nullable(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "That date is not valid.").nullable().optional(),
  brandId: uuid.nullable(),
  projectId: uuid.nullable().optional(),
  format: z.string().trim().max(40).nullable().optional(),
  size: z.string().trim().max(40).nullable().optional(),
  source: z.enum(Object.keys(TICKET_SOURCES) as [TicketSource, ...TicketSource[]]).nullable().optional(),
  parentId: uuid.nullable().optional(),
  estimateMinutes: z.number().int().min(1, "An estimate is at least a minute.").max(60000, "That estimate is too long.").nullable().optional(),
};

const links = z.array(z.string().trim().max(500).regex(/^https:\/\/\S+$/, "A link has to start with https://.")).max(5, "Add at most 5 links.").optional();

export const createTicketSchema = z
  .object({ ...words, status: status.exclude(["done"]), assigneeId: person, reviewerId: person, links })
  .strict()
  .refine((v) => !v.startDate || !v.dueDate || v.startDate <= v.dueDate, "The start date has to be on or before the due date.");
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const ticketChangesSchema = z
  .object({ ...words, assigneeId: person, reviewerId: person, reporterId: person, progress: z.number().int().min(0).max(100) })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change.");
export type TicketChanges = z.infer<typeof ticketChangesSchema>;

export const logTimeSchema = z
  .object({
    ticketId: uuid,
    minutes: z.number().int().min(1).max(1440, "Log 24 hours at most at a time."),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "That date is not valid."),
    note: z.string().trim().max(200),
  })
  .strict();

export const moveTicketSchema = z.object({ ticketId: uuid, status, position: z.number().finite().nullable(), note: z.string().trim().max(1000).optional() }).strict();

export const ticketCommentSchema = z.object({ ticketId: uuid, body: z.string().trim().min(1, "Write something first.").max(2000), mentions: z.array(uuid).max(10), versionId: uuid.optional(), showClient: z.boolean().optional() }).strict();

export const ticketAttachmentSchema = z
  .object({
    ticketId: uuid,
    name: z.string().trim().max(200),
    path: z.string().min(1).max(500).optional(),
    link: z.string().trim().max(500).regex(/^https:\/\/\S+$/, "A link has to start with https://.").optional(),
  })
  .strict()
  .refine((v) => Boolean(v.path) !== Boolean(v.link), "Attach a file or a link, not both.");
