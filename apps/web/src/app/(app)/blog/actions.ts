"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, ESTIMATED_CREDITS, blogBodySchema, blogBriefSchema, blogCtaSchema, blogFaqsSchema, safeLink } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createJob } from "@/lib/api/jobs";
import { assertBalance } from "@/lib/api/studio-jobs";
import { blogImageUrls } from "@/lib/server-only/blog";

const uuid = z.string().uuid();
const EDIT = { feature: "blog", level: "edit" } as const;
const VIEW = { feature: "blog", level: "view" } as const;

const saveInput = z
  .object({
    /** Absent for a post that was never saved. */
    id: uuid.optional(),
    /** The version being edited, so nobody saves over someone else's change without knowing. */
    version: z.number().int().positive().optional(),
    brandId: uuid,
    title: z.string().trim().min(1, "Add a title first.").max(200),
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, numbers and dashes for the web address.").max(100),
    category: z.string().trim().max(60),
    author: z.string().trim().max(100),
    excerpt: z.string().trim().max(500),
    metaTitle: z.string().trim().max(120),
    metaDescription: z.string().trim().max(320),
    coverAssetId: uuid.nullable(),
    coverAlt: z.string().trim().max(300),
    body: blogBodySchema,
    faqs: blogFaqsSchema,
    cta: blogCtaSchema.refine((c) => !c.url.trim() || safeLink(c.url) !== null, "That button link is not a web address."),
    template: z.enum(["classic", "magazine", "minimal", "bold"]),
    theme: z.enum(["light", "dark"]),
  })
  .strict();

/** The database words its own rule breaks plainly; pass those through and hide anything else. */
function dbFailure(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "23505") return new AppError("VALIDATION_ERROR", "Another post of this brand already uses that web address. Change it and save again.", 400);
  // Our own rules say why; Postgres' own refusals ("row-level security", "permission denied") mean no access.
  if (error.code === "42501") {
    return new AppError("FORBIDDEN", /row-level security|permission denied/i.test(error.message) ? "You are not allowed to change blog posts." : error.message, 403);
  }
  if (error.code === "P0001") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

function refresh(id: string) {
  revalidatePath("/blog");
  revalidatePath(`/blog/${id}`);
}

export const saveBlogAction = withOrgAction({ ...EDIT, input: saveInput }, async (ctx, i) => {
  const row = {
    title: i.title,
    slug: i.slug,
    category: i.category,
    author_name: i.author,
    excerpt: i.excerpt,
    meta_title: i.metaTitle,
    meta_description: i.metaDescription,
    cover_asset_id: i.coverAssetId,
    cover_alt: i.coverAlt,
    body: i.body as Json,
    faqs: i.faqs as Json,
    cta: i.cta as Json,
    template: i.template,
    theme: i.theme,
  };
  const RESULT = "id, version, status";
  if (!i.id) {
    const { data, error } = await ctx.supabase.from("blog_posts").insert({ org_id: ctx.orgId, brand_id: i.brandId, ...row }).select(RESULT).single();
    if (error) throw dbFailure(ctx, "create blog post failed", error);
    refresh(data.id);
    return data;
  }
  if (!i.version) throw new AppError("VALIDATION_ERROR", "Reload the page and try again.", 400);
  const { data, error } = await ctx.supabase.from("blog_posts").update(row).eq("org_id", ctx.orgId).eq("id", i.id).eq("version", i.version).select(RESULT).maybeSingle();
  if (error) throw dbFailure(ctx, "save blog post failed", error);
  if (!data) throw new AppError("VALIDATION_ERROR", "Someone else changed or deleted this post while you were writing. Copy your text, then reload the page.", 409);
  refresh(data.id);
  return data;
});

const note = z.string().trim().max(1000).default("");

export const submitBlogAction = withOrgAction({ ...EDIT, input: z.object({ id: uuid, note }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("submit_blog_post", { p_post: i.id, p_note: i.note });
  if (error) throw dbFailure(ctx, "submit blog post failed", error);
  refresh(i.id);
  return {};
});

export const withdrawBlogAction = withOrgAction({ ...EDIT, input: z.object({ id: uuid }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("withdraw_blog_post", { p_post: i.id });
  if (error) throw dbFailure(ctx, "withdraw blog post failed", error);
  refresh(i.id);
  return {};
});

/** Who may approve is decided by the database: the same people as for social posts. */
export const decideBlogAction = withOrgAction(
  { ...VIEW, input: z.object({ id: uuid, version: z.number().int().positive(), decision: z.enum(["approve", "send_back"]), note }).strict() },
  async (ctx, i) => {
    const { error } = await ctx.supabase.rpc("decide_blog_post", { p_post: i.id, p_version: i.version, p_decision: i.decision, p_note: i.note });
    if (error) throw dbFailure(ctx, "decide blog post failed", error);
    refresh(i.id);
    return {};
  },
);

export const deleteBlogAction = withOrgAction({ ...EDIT, input: z.object({ id: uuid }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.from("blog_posts").delete().eq("org_id", ctx.orgId).eq("id", i.id).select("id");
  if (error) throw dbFailure(ctx, "delete blog post failed", error);
  if (!data?.length) throw new AppError("FORBIDDEN", "You can delete your own drafts. An admin can delete any post.", 403);
  revalidatePath("/blog");
  return {};
});

/** Fresh links for pictures in the editor and the preview: the ones a page was opened with expire after ten minutes. */
export const blogImageUrlsAction = withOrgAction({ ...VIEW, write: false, input: z.object({ ids: z.array(uuid).max(200) }).strict() }, async (ctx, i) =>
  blogImageUrls(ctx.supabase, ctx.orgId, i.ids),
);

/** Write a first draft with AI from the form's answers. Spends credits, so it needs Full access, like the studios. */
export const startBlogDraftAction = withOrgAction(
  { feature: "blog", level: "full", input: z.object({ brandId: uuid, brief: blogBriefSchema }).strict() },
  async (ctx, { brandId, brief }) => {
    // Everything named in the form must belong to this workspace and brand.
    const { data: brand } = await ctx.supabase.from("brands").select("id").eq("id", brandId).eq("org_id", ctx.orgId).maybeSingle();
    if (!brand) throw new AppError("NOT_FOUND", "That brand was not found.", 404);
    if (brief.source.kind === "trend") {
      const { data } = await ctx.supabase.from("trend_signals").select("id").eq("id", brief.source.signalId).eq("org_id", ctx.orgId).eq("brand_id", brandId).maybeSingle();
      if (!data) throw new AppError("NOT_FOUND", "That trend was not found for this brand.", 404);
    } else if (brief.source.kind === "strategy") {
      const { data } = await ctx.supabase.from("strategies").select("content_calendar").eq("id", brief.source.strategyId).eq("org_id", ctx.orgId).eq("brand_id", brandId).maybeSingle();
      if (!data?.content_calendar?.[brief.source.index]) throw new AppError("NOT_FOUND", "That planned post was not found for this brand.", 404);
    }
    await assertBalance(ctx, ESTIMATED_CREDITS["blog.draft"] ?? 1);
    const { jobId } = await createJob(ctx, { kind: "blog.draft", brandId, input: brief as Json });
    revalidatePath("/blog");
    return { jobId };
  },
);
