"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, ESTIMATED_CREDITS } from "@growth-os/shared";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { createJob } from "@/lib/api/jobs";
import { assertBalance } from "@/lib/api/studio-jobs";

// Who may submit, approve or comment is decided by the database (review_level), so these actions only need the
// caller to be a member who can see the review feature. The database functions use the caller's own identity.
const FEATURE = "review";
const uuid = z.string().uuid();
const note = z.string().trim().max(1000).optional();

/** The database raises plain-language messages for rule breaks; pass those through and hide anything else. */
function dbFailure(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "P0002") return new AppError("NOT_FOUND", error.message, 404);
  if (error.code === "22023" || error.code === "P0001" || error.code === "23514") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

/** Send an item for review, to one chosen reviewer or to everyone who can approve. */
export const submitForReviewAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ itemId: uuid, reviewerId: uuid.optional(), note }).strict() },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase.rpc("submit_for_review", { p_item: i.itemId, p_reviewer: i.reviewerId ?? null, p_note: i.note ?? null });
    if (error) throw dbFailure(ctx, "submit for review failed", error);
    revalidatePath("/review");
    return { requestId: data };
  },
);

/** Approve or send back one or many items. Each item reports its own result, so one problem never hides the rest. */
export const decideReviewAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ itemIds: z.array(uuid).min(1).max(50), decision: z.enum(["approve", "send_back"]), note }).strict() },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase.rpc("decide_reviews", { p_items: i.itemIds, p_decision: i.decision, p_note: i.note ?? null });
    if (error) throw dbFailure(ctx, "review decision failed", error);
    const results = (data ?? []).map((r) => ({ itemId: r.item_id, ok: r.ok, error: r.error }));
    const done = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok);
    ctx.log.info("review decision", { decision: i.decision, requested: i.itemIds.length, done, failed: failed.length });
    revalidatePath("/review");
    revalidatePath("/notifications");
    if (done === 0) throw new AppError("VALIDATION_ERROR", failed[0]?.error ?? "Nothing could be changed.", 400);
    return { results, done, failedCount: failed.length };
  },
);

/** Take an item back out of review. */
export const cancelReviewAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ itemId: uuid }).strict() },
  async (ctx, i) => {
    const { error } = await ctx.supabase.rpc("cancel_review", { p_item: i.itemId });
    if (error) throw dbFailure(ctx, "cancel review failed", error);
    revalidatePath("/review");
    return {};
  },
);

/** A comment on an item, optionally a reply, optionally mentioning teammates. */
export const addCommentAction = withOrgAction(
  {
    feature: FEATURE,
    level: "view",
    input: z.object({ itemId: uuid, body: z.string().trim().min(1).max(2000), parentId: uuid.optional(), mentions: z.array(uuid).max(10).optional() }).strict(),
  },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase.rpc("add_comment", { p_item: i.itemId, p_body: i.body, p_parent: i.parentId ?? null, p_mentions: i.mentions ?? [] });
    if (error) throw dbFailure(ctx, "add comment failed", error);
    revalidatePath("/review");
    return { commentId: data };
  },
);

/**
 * Attach a reference to a post: a file that was already uploaded and confirmed (it must exist in this workspace's
 * media records) or an https link. The database checks the person's level, the item's status, the 25-per-item
 * limit and the 25 MB size; size and type of a file come from the upload record, never from the browser.
 */
export const addAttachmentAction = withOrgAction(
  {
    feature: FEATURE,
    level: "view",
    input: z
      .object({
        itemId: uuid,
        name: z.string().trim().min(1, "Give the attachment a name.").max(200),
        path: z.string().min(1).max(500).optional(),
        link: z.string().trim().max(500).optional(),
      })
      .strict(),
  },
  async (ctx, i) => {
    if (Boolean(i.path) === Boolean(i.link)) throw new AppError("VALIDATION_ERROR", "Attach a file or a link, not both.", 400);
    // A file path must live inside this workspace; the database checks the upload record as well.
    if (i.path && !i.path.startsWith(`org/${ctx.orgId}/`)) throw new AppError("FORBIDDEN", "That file does not belong to this workspace.", 403);
    const { data, error } = await ctx.supabase.rpc("add_attachment", { p_item: i.itemId, p_name: i.name, p_path: i.path ?? null, p_link: i.link ?? null });
    if (error) throw dbFailure(ctx, "add attachment failed", error);
    revalidatePath("/review");
    return { attachmentId: data };
  },
);

export const removeAttachmentAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ attachmentId: uuid }).strict() },
  async (ctx, i) => {
    const { error } = await ctx.supabase.rpc("remove_attachment", { p_attachment: i.attachmentId });
    if (error) throw dbFailure(ctx, "remove attachment failed", error);
    revalidatePath("/review");
    return {};
  },
);

/**
 * Swap the picture, video or PDF of a post for files that were just uploaded and checked. The database confirms they
 * belong to this workspace, and takes the approval away from a post that had one.
 */
export const replaceMediaAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ itemId: uuid, assetIds: z.array(uuid).min(1).max(10) }).strict() },
  async (ctx, i) => {
    const { error } = await ctx.supabase.rpc("replace_content_media", { p_item: i.itemId, p_assets: i.assetIds });
    if (error) throw dbFailure(ctx, "replace media failed", error);
    revalidatePath("/review");
    revalidatePath("/publishing");
    return {};
  },
);

/** People who may approve in this workspace (for the reviewer picker). */
export const reviewerOptionsAction = withOrgAction({ feature: FEATURE, level: "view" }, async (ctx) => {
  const { data, error } = await ctx.supabase.rpc("reviewer_options", { p_org: ctx.orgId });
  if (error) throw dbFailure(ctx, "reviewer options failed", error);
  return { reviewers: (data ?? []).map((r) => ({ userId: r.user_id, name: r.full_name?.trim() || "Teammate", role: r.role })) };
});

/**
 * The AI rewrites a post as the note asks (about 1 credit). Only a post that is not in review or approved can be revised,
 * and only by someone who can edit in review. The worker reserves and settles the credits, and the database applies the
 * result (counts the revision, sets the post back to Ready).
 */
export const reviseWithAiAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ itemId: uuid, note: z.string().trim().min(1, "Say what should change.").max(1000) }).strict() },
  async (ctx, i) => {
    const { data: item } = await ctx.supabase.from("content_items").select("id, brand_id, status").eq("id", i.itemId).eq("org_id", ctx.orgId).maybeSingle();
    if (!item) throw new AppError("NOT_FOUND", "That post was not found.", 404);
    if (!["draft", "ready", "rejected"].includes(item.status)) {
      throw new AppError("VALIDATION_ERROR", "This post is in review or already approved. Send it back first, then revise it.", 400);
    }
    // The same level the database asks for when sending a post for review (Edit).
    const { data: level } = await ctx.supabase.rpc("my_feature_level", { p_org: ctx.orgId, p_feature: FEATURE });
    if ((level ?? 0) < 2 && ctx.role !== "reviewer") throw new AppError("FORBIDDEN", "You need Edit access to revise posts. An admin can grant it in Team & access.", 403);
    await assertBalance(ctx, ESTIMATED_CREDITS["content.revise"] ?? 1);
    const { jobId } = await createJob(ctx, { kind: "content.revise", brandId: item.brand_id, input: { content_item_id: item.id, note: i.note } });
    revalidatePath("/review");
    return { jobId, estimatedCredits: ESTIMATED_CREDITS["content.revise"] ?? 1 };
  },
);
