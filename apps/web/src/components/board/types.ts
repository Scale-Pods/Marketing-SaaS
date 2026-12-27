import type { BoardTicket, FileType, TicketVersion } from "@growth-os/shared";

export interface Person {
  userId: string;
  name: string;
  avatar: string | null;
  /** Board access: 1 view, 2 edit, 3 full. */
  level: number;
}

/** A project a task can sit in. */
export interface BoardProject {
  id: string;
  name: string;
  brandId: string | null;
  status: string;
}

export type BoardLevel = "view" | "edit" | "full";

/** A stored file of a task, with a short-lived link to look at it and one to save it. */
export interface TaskFile {
  id: string;
  name: string;
  type: FileType;
  view: string | null;
  download: string;
}

export interface TicketDetail {
  ticket: BoardTicket;
  /** What this task is part of, when it is a subtask. */
  parent: { number: number; title: string } | null;
  subtasks: BoardTicket[];
  time: { id: string; userId: string | null; minutes: number; day: string; note: string }[];
  comments: { id: string; authorId: string | null; body: string; at: string; versionId: string | null }[];
  /** Newest first. */
  versions: (TicketVersion & { files: TaskFile[] })[];
  /** The post in Creative Review this task is about, and the ones it could be. */
  post: { id: string; title: string; status: string } | null;
  posts: { id: string; title: string }[];
  activity: { id: string; actorId: string | null; action: string; detail: Record<string, unknown>; at: string }[];
  attachments: { id: string; name: string; href: string | null; isLink: boolean; addedBy: string | null }[];
}
