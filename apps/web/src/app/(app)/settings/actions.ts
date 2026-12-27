"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";

// Every member holds at least view on this. A person's own profile is private to them (row-level security);
// workspace changes are also checked for owner or admin here and again by the database.
const FEATURE = "brand";

function requireManager(ctx: OrgContext) {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only an owner or admin can change workspace settings.", 403);
}

function failed(ctx: OrgContext, what: string, message: string): AppError {
  ctx.log.error(what, { error: message });
  return new AppError("INTERNAL_ERROR", "Could not save that. Please try again.", 500);
}

const nameInput = z.object({ name: z.string().trim().min(1, "Enter a name.").max(80) }).strict();

export const updateMyNameAction = withOrgAction({ feature: FEATURE, level: "view", input: nameInput }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.from("profiles").update({ full_name: i.name }).eq("id", ctx.user.id).select("id");
  if (error) throw failed(ctx, "profile name not saved", error.message);
  if (!data?.length) throw new AppError("NOT_FOUND", "Your profile was not found. Sign in again.", 404);
  revalidatePath("/", "layout");
  return {};
});

export const setEmailNotificationsAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ enabled: z.boolean() }).strict() },
  async (ctx, i) => {
    const { data, error } = await ctx.supabase.from("profiles").update({ email_notifications: i.enabled }).eq("id", ctx.user.id).select("id");
    if (error) throw failed(ctx, "email choice not saved", error.message);
    if (!data?.length) throw new AppError("NOT_FOUND", "Your profile was not found. Sign in again.", 404);
    revalidatePath("/settings", "layout");
    return { enabled: i.enabled };
  },
);

export const renameWorkspaceAction = withOrgAction({ feature: FEATURE, level: "view", input: nameInput }, async (ctx, i) => {
  requireManager(ctx);
  const { data, error } = await ctx.supabase.from("organizations").update({ name: i.name }).eq("id", ctx.orgId).select("id");
  if (error) throw failed(ctx, "workspace not renamed", error.message);
  if (!data?.length) throw new AppError("FORBIDDEN", "Only an owner or admin can rename this workspace.", 403);
  revalidatePath("/", "layout");
  return {};
});

const profileInput = z.object({ teamSize: z.enum(["solo", "2_5", "6_10", "11_50", "50_plus"]), kind: z.enum(["business", "agency", "creator", "other"]) }).strict();

/** What was asked when the workspace was made. The database lets only owners and admins change it. */
export const setWorkspaceProfileAction = withOrgAction({ feature: FEATURE, level: "view", input: profileInput }, async (ctx, i) => {
  const { data, error } = await ctx.supabase
    .from("organizations")
    .update({ team_size: i.teamSize, org_kind: i.kind, updated_at: new Date().toISOString() })
    .eq("id", ctx.orgId)
    .select("id");
  if (error) throw failed(ctx, "workspace size not saved", error.message);
  if (!data?.length) throw new AppError("FORBIDDEN", "Only an owner or admin can change this.", 403);
  revalidatePath("/settings");
  revalidatePath("/dashboard");
  return {};
});

export const setWorkspacePauseAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ what: z.enum(["ai", "publishing"]), paused: z.boolean() }).strict() },
  async (ctx, i) => {
    requireManager(ctx);
    const { error } = await ctx.supabase.rpc("set_workspace_pause", { p_org: ctx.orgId, p_what: i.what, p_paused: i.paused });
    if (error) {
      if (error.code === "42501") throw new AppError("FORBIDDEN", "Only an owner or admin can pause or resume this workspace.", 403);
      throw failed(ctx, "workspace switch not saved", error.message);
    }
    revalidatePath("/", "layout");
    return { paused: i.paused };
  },
);
