"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, addVersionSchema, boardViewIdSchema, boardViewSaveSchema, createTicketSchema, logTimeSchema, moveTicketSchema, ticketAttachmentSchema, ticketChangesSchema, ticketCommentSchema } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";

// Who may create, change, accept or delete is decided by the database (board_* functions), which uses the caller's own
// identity. These actions check the input and pass its plain-words refusals on.
const FEATURE = "board";
const uuid = z.string().uuid();

function dbFailure(ctx: OrgContext, what: string, error: { code?: string; message: string }): AppError {
  if (error.code === "42501") return new AppError("FORBIDDEN", error.message, 403);
  if (error.code === "22023" || error.code === "P0001") return new AppError("VALIDATION_ERROR", error.message, 400);
  ctx.log.error(what, { error: error.message, code: error.code });
  return new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
}

/** A task of the workspace the person is in: someone who belongs to two workspaces never changes one from the other. */
async function assertHere(ctx: OrgContext, ticketId: string) {
  const { data } = await ctx.supabase.from("tickets").select("id").eq("id", ticketId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That task was not found.", 404);
}

const done = () => {
  revalidatePath("/files");
  revalidatePath("/board");
  revalidatePath("/projects", "layout");
  return {};
};

export const createTicketAction = withOrgAction({ feature: FEATURE, level: "edit", input: createTicketSchema }, async (ctx, i) => {
  const { data: id, error } = await ctx.supabase.rpc("board_create_ticket", {
    p_org: ctx.orgId,
    p_title: i.title,
    p_description: i.description,
    p_type: i.type,
    p_priority: i.priority,
    p_status: i.status,
    p_brand: i.brandId,
    p_assignee: i.assigneeId,
    p_reviewer: i.reviewerId,
    p_due: i.dueDate,
    p_project: i.projectId ?? null,
    p_format: i.format ?? null,
    p_size: i.size ?? null,
    p_source: i.source ?? null,
    p_parent: i.parentId ?? null,
    p_estimate: i.estimateMinutes ?? null,
    p_start: i.startDate ?? null,
  });
  if (error) throw dbFailure(ctx, "create task failed", error);
  // The task exists now: a reference link that cannot be added is reported, never swallowed.
  let problem: string | null = null;
  for (const link of i.links ?? []) {
    const added = await ctx.supabase.rpc("board_add_attachment", { p_ticket: id, p_name: link.replace(/^https:\/\//, "").slice(0, 200), p_path: null, p_link: link });
    if (added.error) problem = dbFailure(ctx, "reference link failed", added.error).message;
  }
  const { data } = await ctx.supabase.from("tickets").select("number").eq("id", id).eq("org_id", ctx.orgId).single();
  done();
  return { number: data?.number ?? null, problem };
});

export const updateTicketAction = withOrgAction(
  // The schema is checked again inside: a server action's options may not hold functions of their own.
  { feature: FEATURE, level: "edit", input: z.object({ ticketId: uuid, changes: z.record(z.unknown()) }).strict() },
  async (ctx, i) => {
    const changes = ticketChangesSchema.safeParse(i.changes);
    if (!changes.success) throw new AppError("VALIDATION_ERROR", changes.error.issues[0]?.message ?? "That change is not valid.", 400);
    await assertHere(ctx, i.ticketId);
    const c = changes.data;
    const columns: Record<string, Json> = {};
    const names = { title: "title", description: "description", type: "type", priority: "priority", dueDate: "due_date", startDate: "start_date", brandId: "brand_id", assigneeId: "assignee_id", reviewerId: "reviewer_id", reporterId: "reporter_id", projectId: "project_id", format: "format", size: "size", source: "source", parentId: "parent_id", estimateMinutes: "estimate_minutes", progress: "progress" } as const;
    for (const [key, column] of Object.entries(names)) if (key in c) columns[column] = c[key as keyof typeof c] ?? null;
    const { error } = await ctx.supabase.rpc("board_update_ticket", { p_ticket: i.ticketId, p_changes: columns });
    if (error) throw dbFailure(ctx, "update task failed", error);
    return done();
  },
);

export const moveTicketAction = withOrgAction({ feature: FEATURE, level: "edit", input: moveTicketSchema }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("board_move_ticket", { p_ticket: i.ticketId, p_status: i.status, p_position: i.position, p_note: i.note ?? null });
  if (error) throw dbFailure(ctx, "move task failed", error);
  return done();
});

export const deleteTicketAction = withOrgAction({ feature: FEATURE, level: "full", input: z.object({ ticketId: uuid }).strict() }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("board_delete_ticket", { p_ticket: i.ticketId });
  if (error) throw dbFailure(ctx, "delete task failed", error);
  return done();
});

export const logTimeAction = withOrgAction({ feature: FEATURE, level: "edit", input: logTimeSchema }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("board_log_time", { p_ticket: i.ticketId, p_minutes: i.minutes, p_day: i.day, p_note: i.note });
  if (error) throw dbFailure(ctx, "log time failed", error);
  return done();
});

export const removeTimeAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ entryId: uuid }).strict() }, async (ctx, i) => {
  const { data } = await ctx.supabase.from("ticket_time").select("id").eq("id", i.entryId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That time entry was not found.", 404);
  const { error } = await ctx.supabase.rpc("board_delete_time", { p_entry: i.entryId });
  if (error) throw dbFailure(ctx, "remove time failed", error);
  return done();
});

export const addTicketCommentAction = withOrgAction({ feature: FEATURE, level: "edit", input: ticketCommentSchema }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { data: commentId, error } = await ctx.supabase.rpc("board_add_comment", { p_ticket: i.ticketId, p_body: i.body, p_mentions: i.mentions, p_version: i.versionId ?? null });
  if (error) throw dbFailure(ctx, "comment failed", error);
  done();
  // A comment is private until this works, so a failure here never shows the client anything by mistake.
  if (i.showClient) {
    const shown = await ctx.supabase.rpc("ticket_comment_share", { p_comment: commentId, p_visible: true });
    if (shown.error) {
      ctx.log.error("showing a comment to the client failed", { error: shown.error.message });
      throw new AppError("INTERNAL_ERROR", "The comment was saved for your team, but the client cannot see it yet. Use “Show to client” on it.", 500);
    }
  }
  return {};
});

export const addVersionAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: addVersionSchema },
  async (ctx, { ticketId, note, files, send }) => {
    await assertHere(ctx, ticketId);
    if (files.some((f) => !f.path.startsWith(`org/${ctx.orgId}/`))) throw new AppError("FORBIDDEN", "That file does not belong to this workspace.", 403);
    const { error } = await ctx.supabase.rpc("board_add_version", { p_ticket: ticketId, p_note: note, p_paths: files.map((f) => f.path), p_names: files.map((f) => f.name), p_send: send });
    if (error) throw dbFailure(ctx, "add version failed", error);
    return done();
  },
);

export const deleteVersionAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ versionId: uuid }).strict() }, async (ctx, i) => {
  const { data } = await ctx.supabase.from("ticket_versions").select("id").eq("id", i.versionId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That version was not found.", 404);
  const { error } = await ctx.supabase.rpc("board_delete_version", { p_version: i.versionId });
  if (error) throw dbFailure(ctx, "remove version failed", error);
  return done();
});

export const deliverTicketAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ ticketId: uuid, delivered: z.boolean() }).strict() }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("board_deliver_ticket", { p_ticket: i.ticketId, p_delivered: i.delivered });
  if (error) throw dbFailure(ctx, "deliver failed", error);
  return done();
});

export const linkCreativeAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ ticketId: uuid, itemId: uuid.nullable() }).strict() }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("board_link_creative", { p_ticket: i.ticketId, p_item: i.itemId });
  if (error) throw dbFailure(ctx, "link post failed", error);
  return done();
});

export const addTicketAttachmentAction = withOrgAction(
  { feature: FEATURE, level: "edit", input: z.object({ ticketId: uuid, name: z.string().max(200), path: z.string().max(500).optional(), link: z.string().max(500).optional() }).strict() },
  async (ctx, i) => {
    const input = ticketAttachmentSchema.safeParse(i);
    if (!input.success) throw new AppError("VALIDATION_ERROR", input.error.issues[0]?.message ?? "That cannot be attached.", 400);
    const { ticketId, name, path, link } = input.data;
    await assertHere(ctx, ticketId);
    if (path && !path.startsWith(`org/${ctx.orgId}/`)) throw new AppError("FORBIDDEN", "That file does not belong to this workspace.", 403);
    const { error } = await ctx.supabase.rpc("board_add_attachment", { p_ticket: ticketId, p_name: name, p_path: path ?? null, p_link: link ?? null });
    if (error) throw dbFailure(ctx, "attach failed", error);
    return done();
  },
);

export const removeTicketAttachmentAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ attachmentId: uuid }).strict() }, async (ctx, i) => {
  const { data } = await ctx.supabase.from("ticket_attachments").select("id").eq("id", i.attachmentId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That file was not found.", 404);
  const { error } = await ctx.supabase.rpc("board_remove_attachment", { p_attachment: i.attachmentId });
  if (error) throw dbFailure(ctx, "remove attachment failed", error);
  return done();
});

// A person's own saved views. Anyone who can see the Board may keep them.
export const saveBoardViewAction = withOrgAction(
  { feature: FEATURE, level: "view", input: z.object({ name: z.string(), settings: z.record(z.unknown()) }).strict() },
  async (ctx, i) => {
    const view = boardViewSaveSchema.safeParse(i);
    if (!view.success) throw new AppError("VALIDATION_ERROR", view.error.issues[0]?.message ?? "That view cannot be saved.", 400);
    const { data, error } = await ctx.supabase.rpc("board_view_save", { p_org: ctx.orgId, p_name: view.data.name, p_settings: view.data.settings });
    if (error) throw dbFailure(ctx, "save view failed", error);
    revalidatePath("/board");
    return { id: data };
  },
);

export const deleteBoardViewAction = withOrgAction({ feature: FEATURE, level: "view", input: boardViewIdSchema }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("board_view_delete", { p_view: i.viewId });
  if (error) throw dbFailure(ctx, "delete view failed", error);
  if (!data) throw new AppError("NOT_FOUND", "That view was not found.", 404);
  revalidatePath("/board");
  return {};
});

// ---- Client View ----
export const sendToClientAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ ticketId: uuid }).strict() }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("ticket_client_send", { p_ticket: i.ticketId });
  if (error) throw dbFailure(ctx, "send to client failed", error);
  return done();
});

export const hideFromClientAction = withOrgAction({ feature: FEATURE, level: "full", input: z.object({ ticketId: uuid, hidden: z.boolean() }).strict() }, async (ctx, i) => {
  await assertHere(ctx, i.ticketId);
  const { error } = await ctx.supabase.rpc("ticket_client_hide", { p_ticket: i.ticketId, p_hidden: i.hidden });
  if (error) throw dbFailure(ctx, "hide from client failed", error);
  return done();
});

export const shareCommentAction = withOrgAction({ feature: FEATURE, level: "edit", input: z.object({ commentId: uuid, visible: z.boolean() }).strict() }, async (ctx, i) => {
  const { data } = await ctx.supabase.from("ticket_comments").select("id").eq("id", i.commentId).eq("org_id", ctx.orgId).maybeSingle();
  if (!data) throw new AppError("NOT_FOUND", "That comment was not found.", 404);
  const { error } = await ctx.supabase.rpc("ticket_comment_share", { p_comment: i.commentId, p_visible: i.visible });
  if (error) throw dbFailure(ctx, "change who sees a comment failed", error);
  return done();
});
