// Client View (migration 68): people outside the workspace who are shown some of its projects. They are not members;
// the database's client_* functions are all they can reach. This is what the screens and server actions share.
import { z } from "zod";

/** The only words a client sees for where their work stands. What needs them comes first. */
export const CLIENT_STAGES = {
  review: "Awaiting your review",
  changes: "Changes in progress",
  production: "In production",
  approved: "Approved",
  delivered: "Delivered",
  on_hold: "On hold",
} as const;
export type ClientStage = keyof typeof CLIENT_STAGES;
export const CLIENT_STAGE_ORDER: ClientStage[] = ["review", "changes", "production", "approved", "delivered", "on_hold"];

export interface ClientTaskRow {
  id: string;
  title: string;
  type: string;
  stage: ClientStage;
  dueDate: string | null;
  /** They sent this request themselves. */
  mine: boolean;
}

export interface ClientWorkspace {
  orgId: string;
  orgName: string;
  clientName: string;
  projects: { id: string; name: string; dueDate: string | null; tasks: ClientTaskRow[] }[];
}

export interface ClientFile {
  id: string;
  name: string;
  contentType: string;
  path: string;
}

export interface ClientTask {
  id: string;
  orgId: string;
  orgName: string;
  projectName: string;
  title: string;
  type: string;
  stage: ClientStage;
  dueDate: string | null;
  format: string | null;
  size: string | null;
  deliveredAt: string | null;
  /** Their own request, in their words. Never the team's notes. */
  brief: string | null;
  awaitingVersionId: string | null;
  versions: { id: string; number: number; sentAt: string; decision: "approved" | "changes" | null; note: string | null; files: ClientFile[] }[];
  comments: { id: string; body: string; at: string; mine: boolean; fromTeam: boolean; name: string }[];
}

const uuid = z.string().uuid();
const projectIds = z.array(uuid).max(50);
const email = z.string().trim().toLowerCase().email("Type a full email address.").max(254);

export const clientInviteSchema = z.object({ email, name: z.string().trim().min(1, "Type the client's name.").max(80), projectIds: projectIds.min(1, "Choose at least one project.") }).strict();
export const clientProjectsSchema = z.object({ clientId: uuid, projectIds }).strict();
export const clientIdSchema = z.object({ clientId: uuid }).strict();

export const clientCommentSchema = z.object({ ticketId: uuid, body: z.string().trim().min(1, "Write something first.").max(2000) }).strict();
export const clientDecideSchema = z
  .object({ ticketId: uuid, versionId: uuid, approve: z.boolean(), note: z.string().trim().max(1000) })
  .strict()
  .refine((v) => v.approve || v.note.length > 0, { message: "Say what should change.", path: ["note"] });
export const clientBriefSchema = z
  .object({
    projectId: uuid,
    title: z.string().trim().min(1, "Give your request a short title.").max(200),
    details: z.string().trim().max(5000),
    dueDate: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  })
  .strict();
