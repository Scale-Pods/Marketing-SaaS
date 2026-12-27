"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ACCESS_FEATURES, AppError } from "@growth-os/shared";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";

// Custom roles and teams. Who may do what is decided in the database (owners and admins of an active workspace);
// this turns its answers into words people can act on.

const id = z.string().uuid();
const name = z.string().trim().min(1, "Please type a name.").max(40, "Keep the name to 40 characters.");
const description = z.string().trim().max(200, "Keep the description to 200 characters.");

function problem(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", /plan/i.test(error.message) ? "Your plan does not include custom roles." : "You are not allowed to do that.", 403);
  if (error.code === "23505") return new AppError("VALIDATION_ERROR", "That name is already used.", 409);
  if (error.code === "23503") return new AppError("VALIDATION_ERROR", "Someone you chose is no longer in this workspace. Refresh and try again.", 409);
  if (error.code === "P0002") return new AppError("NOT_FOUND", "That role no longer exists.", 404);
  if (error.code === "22023" || error.code === "54000") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

const keys = ACCESS_FEATURES.map((f) => f.key) as [string, ...string[]];
const roleInput = z
  .object({ id: id.nullable(), name, description, levels: z.record(z.enum(keys), z.enum(["none", "view", "edit", "full"])) })
  .strict();

export const saveRoleAction = withOrgAction({ feature: "team", level: "edit", input: roleInput }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("save_custom_role", { p_org: ctx.orgId, p_id: i.id, p_name: i.name, p_description: i.description, p_levels: i.levels });
  if (error) throw problem(ctx, "role not saved", error);
  revalidatePath("/settings/team", "layout");
  return {};
});

export const deleteRoleAction = withOrgAction({ feature: "team", level: "edit", input: z.object({ id }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("delete_custom_role", { p_org: ctx.orgId, p_id: i.id });
  if (error) throw problem(ctx, "role not deleted", error);
  revalidatePath("/settings/team", "layout");
  return { withdrawn: data ?? 0 };
});

export const assignRoleAction = withOrgAction({ feature: "team", level: "edit", input: z.object({ userId: id, roleId: id }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("assign_custom_role", { p_org: ctx.orgId, p_user: i.userId, p_role_id: i.roleId });
  if (error) throw problem(ctx, "role not given", error);
  revalidatePath("/settings/team", "layout");
  return {};
});

const step = z.object({ name, kind: z.enum(["anyone", "role", "custom_role", "team", "user"]), value: z.string().max(60).nullable() }).strict();

export const saveApprovalStepsAction = withOrgAction({ feature: "team", level: "edit", input: z.object({ steps: z.array(step).max(3) }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("save_approval_steps", { p_org: ctx.orgId, p_steps: i.steps });
  if (error) {
    if (error.code === "42501") throw new AppError("FORBIDDEN", /plan/i.test(error.message) ? "Your plan does not include approval steps." : "You are not allowed to do that.", 403);
    throw problem(ctx, "approval steps not saved", error);
  }
  revalidatePath("/settings/team", "layout");
  revalidatePath("/review");
  return {};
});

const teamInput = z.object({ id: id.nullable(), name, description, members: z.array(id).max(500) }).strict();

export const saveTeamAction = withOrgAction({ feature: "team", level: "edit", input: teamInput }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("save_team", { p_org: ctx.orgId, p_id: i.id, p_name: i.name, p_description: i.description, p_members: i.members });
  if (error) throw problem(ctx, "team not saved", error);
  revalidatePath("/settings/team", "layout");
  revalidatePath("/board");
  return {};
});

export const deleteTeamAction = withOrgAction({ feature: "team", level: "edit", input: z.object({ id }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.from("teams").delete().eq("id", i.id).eq("org_id", ctx.orgId).select("id");
  if (error) throw problem(ctx, "team not deleted", error);
  if (!data?.length) throw new AppError("FORBIDDEN", "You are not allowed to do that.", 403);
  revalidatePath("/settings/team", "layout");
  revalidatePath("/board");
  return {};
});
