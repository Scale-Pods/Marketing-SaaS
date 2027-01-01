import "server-only";
import { z } from "zod";
import { AppError, STUDIO_PLATFORMS, editVersions, otherPlatforms, platformBlock, versionShape, type PlatformVersion, type PostKind, type StudioPlatformId, type StudioRatio } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import type { OrgContext } from "@/lib/api/with-org";

/** One idea for several platforms: what the three studios accept, check and give back. */

export const alsoInput = z.array(z.enum(STUDIO_PLATFORMS)).max(STUDIO_PLATFORMS.length).default([]);

const hashtags = z.array(z.string().regex(/^#[\p{L}\p{N}_]{1,60}$/u, "Hashtags start with # and have no spaces")).max(30);
export const versionEditsInput = z
  .array(z.object({ platform: z.enum(STUDIO_PLATFORMS), hook: z.string().max(300).optional(), body: z.string().max(3000).optional(), cta: z.string().max(300).optional(), hashtags: hashtags.optional() }).strict())
  .max(STUDIO_PLATFORMS.length)
  .optional();

/** The other platforms of a new post, for the job. Refuses one that cannot take this kind of post, with the reason. */
export function askedVersions(main: StudioPlatformId, also: readonly string[], post: { kind: PostKind; count?: number; drawn?: { ratio: StudioRatio; madeOfWords: boolean } }): Json | undefined {
  const others = otherPlatforms(main, also);
  for (const p of others) {
    const why = platformBlock(p, post.kind, post.count);
    if (why) throw new AppError("VALIDATION_ERROR", why, 400);
  }
  if (others.length === 0) return undefined;
  return others.map((platform) => ({ platform, ...(post.drawn && { aspect_ratio: versionShape(platform, post.drawn.ratio, post.drawn.madeOfWords) }) }));
}

/** What someone typed for the other platforms, put into the versions of the post. */
export function editedVersions<T extends PlatformVersion>(versions: readonly T[], edits: readonly PlatformVersion[]): T[] {
  try {
    return editVersions(versions, edits);
  } catch (e) {
    throw new AppError("VALIDATION_ERROR", e instanceof Error ? e.message : "That could not be changed.", 400);
  }
}

/** The posts a studio job was just saved as: the main one, all of them, and those that can be sent for review now. */
export async function savedPosts(ctx: OrgContext, table: "studio_jobs" | "carousel_jobs" | "video_jobs", id: string, main: string) {
  // Row-level security: only this workspace's own job and posts.
  const job = await ctx.supabase.from(table).select("versions").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  const ids = [main, ...((job.data?.versions ?? []) as PlatformVersion[]).flatMap((v) => (v.content_item_id ? [v.content_item_id] : []))];
  const items = await ctx.supabase.from("content_items").select("id, status").in("id", ids).eq("org_id", ctx.orgId);
  if (job.error || items.error) throw new AppError("INTERNAL_ERROR", "It was saved, but the list of posts could not be read. Open Creative Review to see them.", 500);
  const open = new Set(items.data.filter((i) => ["draft", "ready", "rejected"].includes(i.status)).map((i) => i.id));
  return { contentItemId: main, contentItemIds: ids, toReview: ids.filter((x) => open.has(x)) };
}
