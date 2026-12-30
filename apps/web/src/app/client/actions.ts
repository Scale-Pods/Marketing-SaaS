"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, clientBriefSchema, clientCommentSchema, clientDecideSchema } from "@growth-os/shared";
import { withUserAction, type UserContext } from "@/lib/api/with-user";

// The database checks, with the caller's own identity, that they were shown this task or project.
function dbFailure(ctx: UserContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "P0002") return new AppError("NOT_FOUND", "That was not found. It may no longer be shared with you.", 404);
  if (error.code === "22023") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

const done = () => {
  revalidatePath("/client", "layout");
  return {};
};

export const clientCommentAction = withUserAction(z.object({ ticketId: z.string(), body: z.string() }).strict(), async (ctx, raw) => {
  const i = clientCommentSchema.safeParse(raw);
  if (!i.success) throw new AppError("VALIDATION_ERROR", i.error.issues[0]?.message ?? "Write something first.", 400);
  const { error } = await ctx.supabase.rpc("client_comment", { p_ticket: i.data.ticketId, p_body: i.data.body });
  if (error) throw dbFailure(ctx, "client comment failed", error);
  return done();
});

export const clientDecideAction = withUserAction(z.object({ ticketId: z.string(), versionId: z.string(), approve: z.boolean(), note: z.string() }).strict(), async (ctx, raw) => {
  const i = clientDecideSchema.safeParse(raw);
  if (!i.success) throw new AppError("VALIDATION_ERROR", i.error.issues[0]?.message ?? "Check what you typed.", 400);
  const { error } = await ctx.supabase.rpc("client_decide", { p_ticket: i.data.ticketId, p_version: i.data.versionId, p_approve: i.data.approve, p_note: i.data.note });
  if (error) throw dbFailure(ctx, "client decision failed", error);
  return done();
});

export const clientBriefAction = withUserAction(z.object({ projectId: z.string(), title: z.string(), details: z.string(), dueDate: z.string() }).strict(), async (ctx, raw) => {
  const i = clientBriefSchema.safeParse(raw);
  if (!i.success) throw new AppError("VALIDATION_ERROR", i.error.issues[0]?.message ?? "Check what you typed.", 400);
  const { data, error } = await ctx.supabase.rpc("client_brief", { p_project: i.data.projectId, p_title: i.data.title, p_details: i.data.details, p_due: i.data.dueDate || null });
  if (error) throw dbFailure(ctx, "client request failed", error);
  done();
  return { ticketId: data };
});
