import { zipSync, strToU8, type Zippable } from "fflate";
import { z } from "zod";
import { AppError, BLOG_KITS, type BlogKit } from "@growth-os/shared";
import { buildBlogExport } from "@growth-os/shared/src/blog-export";
import type { BlogPost } from "@growth-os/db";
import { withOrg } from "@/lib/api/with-org";
import { blogAssetIds, loadBlogBrand, toBlogContent } from "@/lib/server-only/blog";
import { readObject } from "@/lib/server-only/r2";

export const maxDuration = 60;

const MAX_BYTES = 100 * 1024 * 1024;
const input = z.object({ id: z.string().uuid(), kit: z.enum(BLOG_KITS.map((k) => k.id) as [BlogKit, ...BlogKit[]]) }).strict();

/** An approved post as a ZIP for the customer's own website. Only what was approved leaves the app. */
export const GET = withOrg({ feature: "blog", level: "edit", input }, async (ctx, { id, kit }) => {
  const { data, error } = await ctx.supabase.from("blog_posts").select("*").eq("org_id", ctx.orgId).eq("id", id).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "The post could not be loaded. Please try again.", 500);
  if (!data) throw new AppError("NOT_FOUND", "That post was not found.", 404);
  const post = data as BlogPost;
  if (post.status !== "approved") throw new AppError("FORBIDDEN", "This post has to be approved before it can be downloaded.", 403);

  const content = toBlogContent(post);
  const ids = [...new Set(blogAssetIds(content).filter((x): x is string => x !== null))];
  const [brandRes, assetsRes] = await Promise.all([
    ctx.supabase.from("brands").select("id, name").eq("org_id", ctx.orgId).eq("id", post.brand_id).single(),
    ids.length
      ? ctx.supabase.from("media_assets").select("id, path, content_type, size_bytes").eq("org_id", ctx.orgId).in("id", ids)
      : Promise.resolve({ data: [] as { id: string; path: string; content_type: string; size_bytes: number }[], error: null }),
  ]);
  if (brandRes.error || assetsRes.error) throw new AppError("INTERNAL_ERROR", "The post could not be loaded. Please try again.", 500);
  const assets = new Map((assetsRes.data ?? []).map((a) => [a.id, a]));
  if ([...assets.values()].reduce((sum, a) => sum + a.size_bytes, 0) > MAX_BYTES) {
    throw new AppError("VALIDATION_ERROR", "The pictures in this post are too large to download together. Use smaller ones.", 413);
  }

  const out = buildBlogExport({
    content,
    slug: post.slug,
    date: post.decided_at ?? post.updated_at,
    brand: await loadBlogBrand(ctx.supabase, ctx.orgId, brandRes.data),
    imageTypes: Object.fromEntries([...assets.values()].map((a) => [a.id, a.content_type])),
    kit,
  });

  const files: Zippable = {};
  for (const [path, text] of Object.entries(out.files)) files[path] = strToU8(text);
  await Promise.all(
    out.images.map(async (i) => {
      try {
        // Pictures are already compressed: packing them again only costs time.
        files[i.path] = [await readObject(assets.get(i.assetId)!.path), { level: 0 }];
      } catch (e) {
        // A page with a hole in it is worse than no download.
        ctx.log.error("blog picture could not be read", { asset_id: i.assetId, error: e instanceof Error ? e.name : "unknown" });
        throw new AppError("INTERNAL_ERROR", "One of the pictures could not be read. Open the post, check its pictures and try again.", 502);
      }
    }),
  );
  const zip = zipSync(files);
  ctx.log.info("blog post downloaded", { blog_post_id: post.id, kit, bytes: zip.length });

  // Sent in pieces: a response sent whole may not be larger than 4.5 MB on our host.
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= zip.length) return controller.close();
      controller.enqueue(zip.subarray(at, (at += 256 * 1024)));
    },
  });
  return new Response(body, {
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${out.fileName}"`, "cache-control": "private, no-store" },
  });
});
