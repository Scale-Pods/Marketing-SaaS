import { z } from "zod";

export const SITE_KINDS = { wordpress: "WordPress", webflow: "Webflow" } as const;
export type SiteKind = keyof typeof SITE_KINDS;

/** What a "blog.publish" job is asked to do. The database checks all of it again when the post is sent. */
export const blogPublishSchema = z
  .object({
    postId: z.string().uuid(),
    siteId: z.string().uuid(),
    /** The approved version the person saw. */
    version: z.number().int().positive(),
    /** False: put it there as a draft (or change a post that is there, leaving it as public or hidden as it is). */
    live: z.boolean(),
  })
  .strict();
export type BlogPublishRequest = z.infer<typeof blogPublishSchema>;
