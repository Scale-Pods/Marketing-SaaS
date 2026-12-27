"use server";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { VIEW_AS_COOKIE, VIEW_AS_MAX_AGE_SECONDS } from "@/lib/view-as";

const roleSchema = z.enum(["admin", "editor", "reviewer", "viewer", "owner"]);

// Default feature level per role (mirrors accept_invitation in the database).
const ROLE_LEVEL: Record<string, "full" | "edit" | "view"> = {
  owner: "full",
  admin: "full",
  editor: "edit",
  reviewer: "view",
  viewer: "view",
};

const TEAM_FEATURES = [
  "brand", "intelligence", "competitors", "trends", "trend_alerts", "strategy", "content_factory",
  "studio", "carousel_studio", "video_studio", "review", "board", "calendar", "publishing", "blog",
  "analytics", "leads", "team",
];

/** Create an invitation. Only a hash of the token is stored; the link is returned once. */
export const createInvitationAction = withOrgAction(
  {
    feature: "team",
    level: "edit",
    input: z.object({ email: z.string().trim().toLowerCase().email().max(254), role: roleSchema, customRoleId: z.string().uuid().optional() }),
  },
  async (ctx, input) => {
    const token = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");

    // RLS + can_invite_role decide whether this caller may invite this role.
    const { error } = await ctx.supabase.from("invitations").insert({
      org_id: ctx.orgId,
      email: input.email,
      role: input.role,
      // with a custom role the database takes the built-in role from it, whatever was sent
      custom_role_id: input.customRoleId ?? null,
      token_hash: tokenHash,
      invited_by: ctx.user.id,
    });
    if (error) {
      if (error.code === "42501") throw new AppError("FORBIDDEN", "You are not allowed to invite that role.", 403);
      if (error.code === "23505") throw new AppError("VALIDATION_ERROR", "An invitation is already pending for that email.", 409);
      throw new AppError("INTERNAL_ERROR", "Could not create the invitation.", 500, error.message);
    }

    revalidatePath("/settings/team", "layout");
    const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    return { link: `${base}/invite/${token}`, email: input.email };
  },
);

export const revokeInvitationAction = withOrgAction(
  { feature: "team", level: "edit", input: z.object({ invitationId: z.string().uuid() }) },
  async (ctx, input) => {
    const { data, error } = await ctx.supabase
      .from("invitations")
      .delete()
      .eq("id", input.invitationId)
      .eq("org_id", ctx.orgId)
      .select("id");
    if (error) throw new AppError("INTERNAL_ERROR", "Could not revoke the invitation.", 500, error.message);
    if (!data?.length) throw new AppError("FORBIDDEN", "You cannot revoke that invitation.", 403);
    revalidatePath("/settings/team", "layout");
    return { revoked: true };
  },
);

export const changeMemberRoleAction = withOrgAction(
  { feature: "team", level: "edit", input: z.object({ userId: z.string().uuid(), role: roleSchema }) },
  async (ctx, input) => {
    // can_modify_membership / can_create_membership in the database enforce who may do this.
    const { data, error } = await ctx.supabase
      .from("memberships")
      .update({ role: input.role, custom_role_id: null })
      .eq("org_id", ctx.orgId)
      .eq("user_id", input.userId)
      .select("user_id");
    if (error) {
      if (error.code === "23514") throw new AppError("FORBIDDEN", "An organization must keep at least one owner.", 403);
      throw new AppError("FORBIDDEN", "You are not allowed to change that member's role.", 403, error.message);
    }
    if (!data?.length) throw new AppError("FORBIDDEN", "You are not allowed to change that member's role.", 403);

    // Re-base the member's explicit feature levels on the new role. A reviewer gets Full on Creative Review
    // (approve and send back) and View elsewhere, the same as accept_invitation in the database.
    const level = ROLE_LEVEL[input.role] ?? "view";
    const { error: faErr } = await ctx.supabase
      .from("feature_access")
      .upsert(
        TEAM_FEATURES.map((feature) => ({
          org_id: ctx.orgId,
          user_id: input.userId,
          feature,
          level: input.role === "reviewer" && feature === "review" ? "full" : level,
        })),
        { onConflict: "org_id,user_id,feature" },
      );
    if (faErr) throw new AppError("INTERNAL_ERROR", "Role changed but feature access could not be updated.", 500, faErr.message);

    revalidatePath("/settings/team", "layout");
    return { updated: true };
  },
);

/**
 * Suspend or restore a member. A suspended person keeps their seat and settings but loses access on their very next
 * request. The database decides who may (owners and admins; an admin cannot touch an owner, another admin or
 * themselves) and refuses to suspend the last owner. Both directions are audited by the membership trigger.
 */
export const setMemberStatusAction = withOrgAction(
  { feature: "team", level: "edit", input: z.object({ userId: z.string().uuid(), status: z.enum(["active", "suspended"]) }).strict() },
  async (ctx, input) => {
    if (input.userId === ctx.user.id) throw new AppError("FORBIDDEN", "You cannot suspend yourself.", 403);
    const { data, error } = await ctx.supabase
      .from("memberships")
      .update({ status: input.status })
      .eq("org_id", ctx.orgId)
      .eq("user_id", input.userId)
      .select("user_id");
    if (error) {
      if (error.code === "23514") throw new AppError("FORBIDDEN", "An organization must keep at least one active owner.", 403);
      throw new AppError("FORBIDDEN", "You are not allowed to change that member.", 403, error.message);
    }
    if (!data?.length) throw new AppError("FORBIDDEN", "You are not allowed to change that member.", 403);
    ctx.log.info("member status changed", { target: input.userId, status: input.status });
    revalidatePath("/settings/team", "layout");
    return { status: input.status };
  },
);

/** Hand the workspace to another active member. Only the current owner can; the database does it in one step and audits it. */
export const transferOwnershipAction = withOrgAction(
  { feature: "team", level: "edit", input: z.object({ newOwnerId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    const { error } = await ctx.supabase.rpc("transfer_ownership", { p_org: ctx.orgId, p_new_owner: input.newOwnerId });
    if (error) {
      if (error.code === "42501") throw new AppError("FORBIDDEN", error.message, 403);
      if (error.code === "22023") throw new AppError("VALIDATION_ERROR", error.message, 400);
      ctx.log.error("transfer ownership failed", { error: error.message, code: error.code });
      throw new AppError("INTERNAL_ERROR", "Could not transfer ownership. Please try again.", 500);
    }
    ctx.log.info("ownership transferred", { to: input.newOwnerId });
    revalidatePath("/settings/team", "layout");
    return { transferred: true };
  },
);

/** Owner only: preview the app as a teammate (menu and screens). Nothing about real access changes. */
export const startViewAsAction = withOrgAction(
  { feature: "team", level: "edit", input: z.object({ userId: z.string().uuid() }).strict() },
  async (ctx, input) => {
    if (ctx.role !== "owner") throw new AppError("FORBIDDEN", "Only the owner can preview the app as someone else.", 403);
    if (input.userId === ctx.user.id) throw new AppError("VALIDATION_ERROR", "Choose a teammate, not yourself.", 400);
    const { data: member } = await ctx.supabase
      .from("memberships")
      .select("user_id")
      .eq("org_id", ctx.orgId)
      .eq("user_id", input.userId)
      .eq("status", "active")
      .maybeSingle();
    if (!member) throw new AppError("NOT_FOUND", "That person is not an active member of this workspace.", 404);
    (await cookies()).set(VIEW_AS_COOKIE, input.userId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: VIEW_AS_MAX_AGE_SECONDS,
    });
    ctx.log.info("view-as started", { target: input.userId });
    revalidatePath("/", "layout");
    return { started: true };
  },
);

export const stopViewAsAction = withOrgAction({ feature: "team", level: "view" }, async (ctx) => {
  (await cookies()).delete(VIEW_AS_COOKIE);
  ctx.log.info("view-as stopped", {});
  revalidatePath("/", "layout");
  return { stopped: true };
});

export const removeMemberAction = withOrgAction(
  { feature: "team", level: "edit", input: z.object({ userId: z.string().uuid() }) },
  async (ctx, input) => {
    const { data, error } = await ctx.supabase
      .from("memberships")
      .delete()
      .eq("org_id", ctx.orgId)
      .eq("user_id", input.userId)
      .select("user_id");
    if (error) {
      if (error.code === "23514") throw new AppError("FORBIDDEN", "The last owner cannot be removed.", 403);
      throw new AppError("FORBIDDEN", "You are not allowed to remove that member.", 403, error.message);
    }
    if (!data?.length) throw new AppError("FORBIDDEN", "You are not allowed to remove that member.", 403);
    revalidatePath("/settings/team", "layout");
    return { removed: true };
  },
);
