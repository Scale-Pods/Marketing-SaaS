import { z } from "zod";

export const SITE_KINDS = { wordpress: "WordPress", webflow: "Webflow", custom: "Custom website" } as const;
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

/** What a website the customer built can be made with, to read its posts by itself. */
export const LIVE_KITS = [
  { id: "php", name: "PHP" },
  { id: "python", name: "Python" },
  { id: "node", name: "Node.js" },
  { id: "react", name: "Next.js" },
] as const;
export type LiveKit = (typeof LIVE_KITS)[number]["id"];

export const connectCustomSchema = z
  .object({
    brandId: z.string().uuid(),
    address: z.string().trim().min(1, "Type the address of your blog page.").max(500),
    kit: z.enum(LIVE_KITS.map((k) => k.id) as [LiveKit, ...LiveKit[]]),
  })
  .strict();

/** "example.com/blog" as https://example.com/blog, or null when it is no public web address. */
export function blogPageAddress(typed: string): string | null {
  const text = typed.trim();
  if (/\s/.test(text)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || !u.hostname.includes(".")) return null;
    return `https://${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}
