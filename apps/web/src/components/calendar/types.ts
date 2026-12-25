import type { PostStatus } from "@/components/ui/StatusBadge";

export interface CalendarFile {
  kind: "image" | "video" | "pdf";
  url: string | null;
  /** A small copy, when there is one. */
  thumb: string | null;
}

export interface CalendarPost {
  id: string;
  status: Extract<PostStatus, "draft" | "scheduled" | "publishing" | "published" | "failed" | "canceled">;
  caption: string;
  scheduledFor: string | null;
  publishedAt: string | null;
  createdAt: string;
  postUrl: string | null;
  error: string | null;
  /** Set when the post was made from a piece of content: its text and files then come from there. */
  contentItemId: string | null;
  story: boolean;
  platform: string | null;
  accountName: string | null;
  files: CalendarFile[];
}

/** green = published, blue = waiting to go out, orange = needs attention. */
export const toneColor = (status: CalendarPost["status"]) =>
  status === "published" ? "var(--accent-green)" : status === "failed" ? "var(--accent-orange)" : "var(--accent-blue)";

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
