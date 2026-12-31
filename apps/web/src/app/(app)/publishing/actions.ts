"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, PLATFORM_LIMITS, validatePostContent, type MediaKindKey, type PlatformKey } from "@growth-os/shared";
import type { Json, ScheduledPost } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { kickPublishScheduler } from "@/lib/server-only/queue";

const uuid = z.string().uuid();
const mediaRef = z.object({ asset_id: uuid }).strict();
const isoTime = z.string().datetime({ offset: true });

const saveInput = z
  .object({
    brandId: uuid,
    accountIds: z.array(uuid).min(1).max(10),
    /** Post this content item. Its text and files are copied by the database; caption and media here are ignored. */
    contentItemId: uuid.optional(),
    caption: z.string().max(5000).default(""),
    media: z.array(mediaRef).max(20).default([]),
    platformOptions: z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean()])).default({}),
    mode: z.enum(["draft", "schedule"]),
    scheduledFor: isoTime.optional(),
  })
  .strict();

const updateInput = z
  .object({
    id: uuid,
    caption: z.string().max(5000).optional(),
    media: z.array(mediaRef).max(20).optional(),
    platformOptions: z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
    mode: z.enum(["draft", "schedule"]).optional(),
    scheduledFor: isoTime.optional(),
  })
  .strict();

const manualInput = z
  .object({
    brandId: uuid,
    body: z.string().max(5000),
    hashtags: z.array(z.string().max(100)).max(30).default([]),
    assetIds: z.array(uuid).max(10).default([]),
    next: z.enum(["save", "review", "approve"]),
    /** Set when a creative is imported for one platform, or handed to one reviewer. */
    platform: z.enum(["instagram", "linkedin", "facebook", "x", "youtube"]).optional(),
    reviewerId: uuid.optional(),
  })
  .strict();

const idInput = z.object({ id: uuid }).strict();
const rescheduleInput = z.object({ id: uuid, scheduledFor: isoTime }).strict();

const OPTS = { feature: "publishing", level: "edit" } as const;

/** Media kinds of a post's attachments, so platform rules can be checked (RLS: own workspace only). */
async function mediaKinds(ctx: OrgContext, media: { asset_id: string }[]): Promise<MediaKindKey[]> {
  if (media.length === 0) return [];
  const ids = media.map((m) => m.asset_id);
  const { data, error } = await ctx.supabase.from("media_assets").select("id, kind").in("id", ids);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not check the attached files.", 500);
  const byId = new Map((data ?? []).map((a) => [a.id, a.kind]));
  return ids.map((id) => {
    const kind = byId.get(id);
    if (!kind) throw new AppError("NOT_FOUND", "One of the attached files was not found. Attach it again.", 404);
    return kind === "pdf" ? "pdf" : kind === "post-video" ? "video" : "image";
  });
}

/** The database words its own rule breaks plainly; pass those through and hide anything else. */
function dbFailure(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "P0001" || error.code === "22023" || error.code === "23514") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

/** The text and file kinds a content item will be posted with (RLS: own workspace only). */
async function contentForPost(ctx: OrgContext, itemId: string, brandId: string): Promise<{ caption: string; kinds: MediaKindKey[] }> {
  const { data: item, error } = await ctx.supabase
    .from("content_items")
    .select("id, post_caption")
    .eq("id", itemId)
    .eq("org_id", ctx.orgId)
    .eq("brand_id", brandId)
    .maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load the content.", 500);
  if (!item) throw new AppError("NOT_FOUND", "That content was not found for this brand.", 404);
  const { data: media, error: mErr } = await ctx.supabase.from("content_item_media").select("kind").eq("content_item_id", itemId).eq("org_id", ctx.orgId);
  if (mErr) throw new AppError("INTERNAL_ERROR", "Could not check the attached files.", 500);
  const kinds = (media ?? []).map((m): MediaKindKey => (m.kind === "pdf" ? "pdf" : m.kind === "video" ? "video" : "image"));
  return { caption: item.post_caption ?? "", kinds };
}

/** Create one post per selected channel. Drafts may be incomplete; scheduled posts must pass the platform rules. */
export const savePostsAction = withOrgAction({ ...OPTS, input: saveInput }, async (ctx, i) => {
  if (i.mode === "schedule" && !i.scheduledFor) throw new AppError("VALIDATION_ERROR", "Choose a time to schedule this post.", 400);

  const { data: accounts, error: aErr } = await ctx.supabase
    .from("social_accounts")
    .select("id, platform, status, brand_id")
    .in("id", i.accountIds)
    .eq("org_id", ctx.orgId)
    .eq("brand_id", i.brandId);
  if (aErr) throw new AppError("INTERNAL_ERROR", "Could not load the channels.", 500);
  if (!accounts || accounts.length !== new Set(i.accountIds).size) throw new AppError("NOT_FOUND", "One of the channels was not found for this brand.", 404);

  if (i.mode === "schedule") {
    const content = i.contentItemId ? await contentForPost(ctx, i.contentItemId, i.brandId) : { caption: i.caption, kinds: await mediaKinds(ctx, i.media) };
    for (const a of accounts) {
      if (a.status !== "active") throw new AppError("VALIDATION_ERROR", "A selected channel needs to be reconnected first.", 400);
      const check = validatePostContent(a.platform as PlatformKey, content.caption, content.kinds, i.platformOptions);
      if (!check.ok) throw new AppError("VALIDATION_ERROR", check.message, 400);
    }
  }

  // "Story" and "made with AI" are the choices the database keeps on a post made from content. Story is for Instagram only.
  const { placement, made_with_ai: madeWithAi, ...otherOptions } = i.platformOptions;
  const rows = accounts.map((a) => ({
    org_id: ctx.orgId,
    brand_id: i.brandId,
    social_account_id: a.id,
    content_item_id: i.contentItemId ?? null,
    caption: i.contentItemId ? "" : i.caption,
    media: i.contentItemId ? [] : (i.media as unknown as Json[]),
    platform_options: { ...(i.contentItemId ? {} : otherOptions), ...(madeWithAi === true ? { made_with_ai: true } : {}), ...(a.platform === "instagram" && placement === "story" ? { placement } : {}) },
    status: i.mode === "schedule" ? ("scheduled" as const) : ("draft" as const),
    scheduled_for: i.mode === "schedule" ? i.scheduledFor! : null,
    created_by: ctx.user.id,
  }));
  // The database refuses past or too-soon times and any change outside the allowed states.
  const { data, error } = await ctx.supabase.from("scheduled_posts").insert(rows).select("id");
  if (error) throw dbFailure(ctx, "save posts failed", error);
  revalidatePath("/content");
  revalidatePath("/review");
  revalidatePath("/publishing");
  revalidatePath("/calendar");
  return { postIds: (data ?? []).map((r) => r.id) };
});

/**
 * Turn text typed into the composer into a content item, then send it for review (or, for a person who is the only
 * possible approver, approve it). Once the item exists, a later step that fails is reported, never swallowed.
 */
export const createManualContentAction = withOrgAction({ ...OPTS, input: manualInput }, async (ctx, i) => {
  const { data: itemId, error } = await ctx.supabase.rpc("create_manual_content", {
    p_brand: i.brandId,
    p_body: i.body,
    p_hashtags: i.hashtags,
    p_platform: i.platform ?? null,
    p_assets: i.assetIds,
  });
  if (error) throw dbFailure(ctx, "create manual content failed", error);
  if (!itemId) throw new AppError("INTERNAL_ERROR", "Could not save the post. Please try again.", 500);
  revalidatePath("/content");
  revalidatePath("/review");
  revalidatePath("/publishing");

  let problem: string | null = null;
  if (i.next !== "save") {
    const sent = await ctx.supabase.rpc("submit_for_review", { p_item: itemId, p_reviewer: i.reviewerId ?? null, p_note: null });
    if (sent.error) problem = dbFailure(ctx, "submit for review failed", sent.error).message;
    else if (i.next === "approve") {
      const decided = await ctx.supabase.rpc("decide_reviews", { p_items: [itemId], p_decision: "approve", p_note: null });
      if (decided.error) problem = dbFailure(ctx, "self approval failed", decided.error).message;
      else if (!decided.data?.[0]?.ok) problem = decided.data?.[0]?.error ?? "The post could not be approved.";
    }
  }
  return { itemId, problem };
});

/** Edit a draft, scheduled, failed or canceled post. The database guards which changes are allowed. */
export const updatePostAction = withOrgAction({ ...OPTS, input: updateInput }, async (ctx, i) => {
  const patch: Partial<ScheduledPost> = {};
  if (i.caption !== undefined) patch.caption = i.caption;
  if (i.media !== undefined) patch.media = i.media as unknown as Json[];
  if (i.platformOptions !== undefined) patch.platform_options = i.platformOptions;
  if (i.mode === "schedule") {
    if (!i.scheduledFor) throw new AppError("VALIDATION_ERROR", "Choose a time to schedule this post.", 400);
    patch.status = "scheduled";
    patch.scheduled_for = i.scheduledFor;
  } else if (i.mode === "draft") {
    patch.status = "draft";
    patch.scheduled_for = null;
  }
  if (Object.keys(patch).length === 0) throw new AppError("VALIDATION_ERROR", "Nothing to change.", 400);
  if (i.mode === "schedule") await assertPostable(ctx, i.id, { caption: i.caption, media: i.media, platformOptions: i.platformOptions });

  const { data, error } = await ctx.supabase.from("scheduled_posts").update(patch).eq("id", i.id).eq("org_id", ctx.orgId).select("id");
  if (error) throw dbFailure(ctx, "post change failed", error);
  if (!data || data.length === 0) throw new AppError("NOT_FOUND", "That post was not found, or it can no longer be edited.", 404);
  revalidatePath("/publishing");
  revalidatePath("/calendar");
  return { id: i.id };
});

export const cancelPostAction = withOrgAction({ ...OPTS, input: idInput }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.from("scheduled_posts").update({ status: "canceled", scheduled_for: null }).eq("id", i.id).eq("org_id", ctx.orgId).select("id");
  if (error) throw dbFailure(ctx, "post change failed", error);
  if (!data || data.length === 0) throw new AppError("NOT_FOUND", "That post was not found, or it can no longer be canceled.", 404);
  revalidatePath("/publishing");
  revalidatePath("/calendar");
  return { id: i.id };
});

/**
 * Delete a piece of content that is waiting to be published. Owners and admins only (the database enforces the same),
 * and never one with a post still in Publishing: that post would be left unable to go out.
 */
export const deleteContentAction = withOrgAction({ ...OPTS, input: idInput }, async (ctx, i) => {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only an owner or admin can delete content.", 403);
  const posts = await ctx.supabase.from("scheduled_posts").select("id").eq("org_id", ctx.orgId).eq("content_item_id", i.id).neq("status", "canceled").limit(1);
  if (posts.error) throw new AppError("INTERNAL_ERROR", "Could not check the posts made from this content.", 500);
  if (posts.data.length > 0) throw new AppError("VALIDATION_ERROR", "A post made from this is in Publishing. Cancel that post first.", 400);
  const { data, error } = await ctx.supabase.from("content_items").delete().eq("id", i.id).eq("org_id", ctx.orgId).in("status", ["ready", "approved"]).select("id");
  if (error) throw dbFailure(ctx, "delete content failed", error);
  if (!data || data.length === 0) throw new AppError("NOT_FOUND", "That content was not found, or it is no longer waiting to be published.", 404);
  revalidatePath("/review");
  revalidatePath("/publishing");
  revalidatePath("/calendar");
  return { id: i.id };
});

export const reschedulePostAction = withOrgAction({ ...OPTS, input: rescheduleInput }, async (ctx, i) => {
  await assertPostable(ctx, i.id);
  const { data, error } = await ctx.supabase.from("scheduled_posts").update({ status: "scheduled", scheduled_for: i.scheduledFor }).eq("id", i.id).eq("org_id", ctx.orgId).select("id");
  if (error) throw dbFailure(ctx, "post change failed", error);
  if (!data || data.length === 0) throw new AppError("NOT_FOUND", "That post was not found, or it can no longer be rescheduled.", 404);
  revalidatePath("/publishing");
  revalidatePath("/calendar");
  return { id: i.id };
});

/**
 * Before an existing post is put on the schedule or sent: it must still be waiting, its channel must work, and what
 * will be posted must fit the platform. `change` holds new text or files that are about to be saved with it.
 */
async function assertPostable(ctx: OrgContext, id: string, change: { caption?: string; media?: { asset_id: string }[]; platformOptions?: Record<string, unknown> } = {}) {
  const { data: post, error } = await ctx.supabase
    .from("scheduled_posts")
    .select("id, status, caption, media, platform_options, social_account_id, content_item_id, brand_id")
    .eq("id", id)
    .eq("org_id", ctx.orgId)
    .maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load the post.", 500);
  if (!post) throw new AppError("NOT_FOUND", "That post was not found.", 404);
  if (!["draft", "scheduled", "failed", "canceled"].includes(post.status)) {
    throw new AppError("VALIDATION_ERROR", "This post is already being published or has been published.", 400);
  }

  const { data: account } = await ctx.supabase.from("social_accounts").select("platform, status").eq("id", post.social_account_id).eq("org_id", ctx.orgId).maybeSingle();
  if (!account) throw new AppError("NOT_FOUND", "The channel for this post was not found.", 404);
  if (account.status !== "active") throw new AppError("VALIDATION_ERROR", "This channel needs to be reconnected before it can post.", 400);
  if (!PLATFORM_LIMITS[account.platform as PlatformKey]) throw new AppError("VALIDATION_ERROR", "That platform is not supported.", 400);

  // A post made from content is checked against the content as it is now: the database copies that over.
  const content = post.content_item_id
    ? await contentForPost(ctx, post.content_item_id, post.brand_id)
    : {
        caption: change.caption ?? post.caption,
        kinds: await mediaKinds(ctx, change.media ?? ((Array.isArray(post.media) ? post.media : []) as { asset_id: string }[])),
      };
  const options = change.platformOptions ?? (post.platform_options as Record<string, unknown> | null) ?? {};
  const check = validatePostContent(account.platform as PlatformKey, content.caption, content.kinds, options);
  if (!check.ok) throw new AppError("VALIDATION_ERROR", check.message, 400);
}

/**
 * "Post now" and "Retry": release the post for immediate publishing. The user's own session may not set the
 * time to "now" (the database requires 5 minutes ahead), so after checking permission and the platform
 * rules with the user's session, the server makes the change with the service role, scoped to this workspace.
 */
async function releaseNow(ctx: OrgContext, id: string) {
  await assertPostable(ctx, id);

  const { data: org, error: orgErr } = await ctx.supabase.from("organizations").select("publishing_paused").eq("id", ctx.orgId).maybeSingle();
  if (orgErr) throw dbFailure(ctx, "check publishing switch failed", orgErr);
  if (org?.publishing_paused) throw new AppError("VALIDATION_ERROR", "Publishing is paused for this workspace. An owner or admin can turn it back on in Settings.", 400);

  const { data: updated, error: upErr } = await createAdminClient()
    .from("scheduled_posts")
    .update({ status: "scheduled", scheduled_for: new Date().toISOString(), attempts: 0, last_error_code: null, last_error_message: null, locked_at: null })
    .eq("id", id)
    .eq("org_id", ctx.orgId)
    .in("status", ["draft", "scheduled", "failed", "canceled"])
    .select("id");
  // The approval rule is enforced by the database for the server too; show its reason.
  if (upErr) throw dbFailure(ctx, "release post failed", upErr);
  if (!updated || updated.length === 0) throw new AppError("VALIDATION_ERROR", "This post is already being published.", 400);

  const kicked = await kickPublishScheduler();
  if (!kicked) ctx.log.warn("could not wake the scheduler; the post will go out within a minute", { post_id: id });
  revalidatePath("/publishing");
  revalidatePath("/calendar");
  return { id, startsWithin: kicked ? "seconds" : "a minute" };
}

export const postNowAction = withOrgAction({ ...OPTS, input: idInput }, async (ctx, i) => releaseNow(ctx, i.id));
export const retryPostAction = withOrgAction({ ...OPTS, input: idInput }, async (ctx, i) => releaseNow(ctx, i.id));
