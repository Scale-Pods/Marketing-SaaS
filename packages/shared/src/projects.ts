import { z } from "zod";
import type { BoardTicket } from "./board";

/** A project's state. The values are the ones the database accepts. */
export const PROJECT_STATUSES = { active: "Active", on_hold: "On hold", done: "Done", archived: "Archived" } as const;
export type ProjectStatus = keyof typeof PROJECT_STATUSES;

/** How far along a project is. `today` is a calendar day such as 2026-12-27. */
export function projectProgress(tickets: readonly Pick<BoardTicket, "status" | "dueDate">[], today: string) {
  const done = tickets.filter((t) => t.status === "done").length;
  return {
    total: tickets.length,
    done,
    overdue: tickets.filter((t) => t.status !== "done" && t.dueDate !== null && t.dueDate < today).length,
    inReview: tickets.filter((t) => t.status === "in_review").length,
    percent: tickets.length ? Math.round((done / tickets.length) * 100) : 0,
  };
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "That date is not valid.").nullable();
const uuid = z.string().uuid();

export const projectSchema = z
  .object({
    id: uuid.nullable(),
    brandId: z.string({ invalid_type_error: "Choose the brand this project is for." }).uuid(),
    name: z.string().trim().min(1, "Give the project a name.").max(80),
    brief: z.string().trim().max(5000),
    goals: z.string().trim().max(2000),
    status: z.enum(Object.keys(PROJECT_STATUSES) as [ProjectStatus, ...ProjectStatus[]]),
    leadId: uuid.nullable(),
    teamId: uuid.nullable(),
    startDate: day,
    dueDate: day,
  })
  .strict()
  .refine((p) => !p.startDate || !p.dueDate || p.dueDate >= p.startDate, { message: "The due date is before the start date.", path: ["dueDate"] });
export type ProjectInput = z.infer<typeof projectSchema>;
