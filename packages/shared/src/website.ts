import { AppError } from "./errors";
import type { BlogContent } from "./blog";

/**
 * What every kind of connected website can do, so sending a post is written once (apps/worker/src/blog/publish.ts).
 * Server code only. Answers come from someone else's server, so each one is checked before it is used.
 */

/** What went wrong, for the caller to act on. The message is written for the customer. */
export type SiteProblem =
  | "login" // connect it again
  | "down" // trying later may help
  | "gone" // the thing itself is no longer there
  | "refused";
export class WebsiteError extends AppError {
  constructor(
    public readonly problem: SiteProblem,
    message: string,
    /** For the log: the website's own code and status, never its text or our password. */
    detail?: string,
    /** The one it clashes with, when something by that name is already there. */
    readonly existingId?: number,
  ) {
    super("PROVIDER_ERROR", message, 502, detail);
    this.name = "WebsiteError";
  }
}

export type PictureId = string | number;
export interface SitePicture {
  id: PictureId;
  url: string;
}
export interface SitePost {
  content: BlogContent;
  slug: string;
  /** ISO time the post was first sent there. */
  date: string;
  /** A picture of the post in the website's own library. */
  picture: (assetId: string) => SitePicture | null;
}

export interface SiteWriter {
  /** The largest picture it takes, in bytes. */
  readonly maxPictureBytes?: number;
  /** Which of these pictures are still in its library, with their addresses. */
  picturesStillThere(ids: PictureId[]): Promise<Map<PictureId, string>>;
  addPicture(file: { name: string; type: string; bytes: Buffer; alt: string }): Promise<SitePicture>;
  /** A hidden draft that carries our mark; the same one when a try before this left it behind. Returns its id. */
  start(mark: string, post: SitePost): Promise<string>;
  /** The whole post. `live` false leaves a post that is public there public. Problem "gone" when it was deleted. */
  write(id: string, post: SitePost, live: boolean): Promise<{ url: string | null; live: boolean }>;
}

export const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
};

export function readJson(body: string): unknown {
  try {
    return JSON.parse(body.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}
