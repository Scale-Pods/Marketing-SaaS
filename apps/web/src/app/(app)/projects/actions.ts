"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, projectSchema } from "@growth-os/shared";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";

// Who may make or change a project is decided by the database (save_project, delete_project).
function dbFailure(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "23505") return new AppError("VALIDATION_ERROR", "This brand already has a project with that name.", 409);
  if (error.code === "P0002") return new AppError("NOT_FOUND", "That project was not found.", 404);
  if (error.code === "22023" || error.code === "54000" || error.code === "23514") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

const changed = () => {
  revalidatePath("/projects", "layout");
  revalidatePath("/board");
};

export const saveProjectAction = withOrgAction(
  // The schema is checked again inside: a server action's options may not hold functions of their own.
  { feature: "board", level: "full", input: z.object({ project: z.unknown() }).strict() },
  async (ctx, i) => {
    const parsed = projectSchema.safeParse(i.project);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "That project is not valid.", 400);
    const p = parsed.data;
    const { data, error } = await ctx.supabase.rpc("save_project", {
      p_org: ctx.orgId,
      p_id: p.id,
      p_brand: p.brandId,
      p_name: p.name,
      p_brief: p.brief,
      p_goals: p.goals,
      p_status: p.status,
      p_lead: p.leadId,
      p_team: p.teamId,
      p_start: p.startDate,
      p_due: p.dueDate,
    });
    if (error) throw dbFailure(ctx, "project not saved", error);
    changed();
    return { id: data };
  },
);

export const deleteProjectAction = withOrgAction({ feature: "board", level: "full", input: z.object({ id: z.string().uuid() }).strict() }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("delete_project", { p_org: ctx.orgId, p_id: i.id });
  if (error) throw dbFailure(ctx, "project not deleted", error);
  changed();
  return {};
});
