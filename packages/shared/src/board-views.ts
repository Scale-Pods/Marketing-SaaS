// Saved views on the Board: a person's own layout, filters, grouping and sorting under a name (migration 67).
import { z } from "zod";
import { BOARD_FILTERS_EMPTY, TICKET_PRIORITIES, TICKET_SORTS, TICKET_STATUSES, TICKET_TYPES, type BoardFilters, type TicketSort } from "./board";

export const BOARD_LAYOUTS = ["board", "list", "timeline", "calendar"] as const;
export type BoardLayout = (typeof BOARD_LAYOUTS)[number];
export const BOARD_GROUPS = ["none", "status", "project", "assignee", "reporter", "priority", "type"] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];
export const BOARD_VIEW_NAME_MAX = 40;

export interface BoardViewSettings {
  layout: BoardLayout;
  filters: BoardFilters;
  group: BoardGroup;
  sorts: TicketSort[];
  /** A team of the workspace, or "" for any. */
  teamId: string;
}

export interface SavedBoardView {
  id: string;
  name: string;
  settings: BoardViewSettings;
}

export const BOARD_VIEW_DEFAULT: BoardViewSettings = { layout: "board", filters: BOARD_FILTERS_EMPTY, group: "none", sorts: ["updated"], teamId: "" };

const SORTS = Object.keys(TICKET_SORTS) as TicketSort[];
const PRIORITIES = Object.keys(TICKET_PRIORITIES) as BoardFilters["priorities"];
const TYPES = Object.keys(TICKET_TYPES) as BoardFilters["types"];
const STATUSES = TICKET_STATUSES.map((s) => s.id) as BoardFilters["statuses"];
const RANGES = ["all", "7", "30", "custom"] as const;
const DATE_FIELDS = ["created", "due"] as const;

const one = <T extends string>(value: unknown, allowed: readonly T[], otherwise: T): T => (allowed.includes(value as T) ? (value as T) : otherwise);
const some = <T extends string>(value: unknown, allowed: readonly T[]): T[] => (Array.isArray(value) ? value.filter((v): v is T => allowed.includes(v as T)) : []);
const words = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.length <= 40).slice(0, 100) : []);
const day = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
const bag = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** A stored view, read forgivingly: a choice the Board no longer offers is dropped, never an error. */
export function readBoardView(raw: unknown): BoardViewSettings {
  const v = bag(raw);
  const f = bag(v.filters);
  const sorts = [...new Set(some(v.sorts, SORTS))].slice(0, 3);
  return {
    layout: one(v.layout, BOARD_LAYOUTS, "board"),
    // spread first, so the order of the keys is the same as an empty filter's
    filters: {
      ...BOARD_FILTERS_EMPTY,
      search: words(f.search, 200),
      assigneeIds: ids(f.assigneeIds),
      reporterIds: ids(f.reporterIds),
      priorities: some(f.priorities, PRIORITIES),
      types: some(f.types, TYPES),
      statuses: some(f.statuses, STATUSES),
      projectIds: ids(f.projectIds),
      dateField: one(f.dateField, DATE_FIELDS, "created"),
      range: one(f.range, RANGES, "all"),
      from: day(f.from),
      to: day(f.to),
    },
    group: one(v.group, BOARD_GROUPS, "none"),
    sorts: sorts.length ? sorts : ["updated"],
    teamId: words(v.teamId, 40),
  };
}

export const sameBoardView = (a: BoardViewSettings, b: BoardViewSettings): boolean => JSON.stringify(readBoardView(a)) === JSON.stringify(readBoardView(b));

const idList = z.array(z.string().max(40)).max(100);
const dayText = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const settingsSchema = z
  .object({
    layout: z.enum(BOARD_LAYOUTS),
    filters: z
      .object({
        search: z.string().max(200),
        assigneeIds: idList,
        reporterIds: idList,
        priorities: z.array(z.enum(PRIORITIES as [string, ...string[]])).max(10),
        types: z.array(z.enum(TYPES as [string, ...string[]])).max(10),
        statuses: z.array(z.enum(STATUSES as [string, ...string[]])).max(10),
        projectIds: idList,
        dateField: z.enum(DATE_FIELDS),
        range: z.enum(RANGES),
        from: dayText,
        to: dayText,
      })
      .strict(),
    group: z.enum(BOARD_GROUPS),
    sorts: z.array(z.enum(SORTS as [TicketSort, ...TicketSort[]])).max(3),
    teamId: z.string().max(40),
  })
  .strict();

export const boardViewSaveSchema = z.object({ name: z.string().trim().min(1, "Give the view a name.").max(BOARD_VIEW_NAME_MAX), settings: settingsSchema }).strict();
export const boardViewIdSchema = z.object({ viewId: z.string().uuid() }).strict();
