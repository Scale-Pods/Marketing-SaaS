"use server";

import { z } from "zod";
import { AppError, ASK_MODELS } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { askError } from "@/lib/server-only/ask";
import { deleteObject } from "@/lib/server-only/r2";

/** Membership is the door; each change is checked by the database, which allows only one's own chats. */
const MEMBER = { feature: "brand", level: "none" } as const;

const fail = (message: string, fallback: string): AppError => askError(message) ?? new AppError("INTERNAL_ERROR", fallback, 500, { reason: message });

export const stopAnswerAction = withOrgAction({ ...MEMBER, input: z.object({ answerId: z.string().uuid() }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("ai_chat_stop", { p_answer: i.answerId });
  if (error) throw fail(error.message, "Could not stop the answer.");
  return { stopping: data === true };
});

export const updateChatAction = withOrgAction(
  {
    ...MEMBER,
    input: z
      .object({ chatId: z.string().uuid(), title: z.string().trim().min(1).max(120).optional(), pinned: z.boolean().optional(), projectId: z.string().uuid().nullable().optional() })
      .strict(),
  },
  async (ctx, i) => {
    const { error } = await ctx.supabase.rpc("ai_chat_update", {
      p_chat: i.chatId,
      p_title: i.title ?? null,
      p_pinned: i.pinned ?? null,
      p_move: i.projectId !== undefined,
      p_project: i.projectId ?? null,
    });
    if (error) throw fail(error.message, "Could not change the chat.");
    return { ok: true };
  },
);

export const deleteChatAction = withOrgAction({ ...MEMBER, input: z.object({ chatId: z.string().uuid() }).strict() }, async (ctx, i) => {
  const { data, error } = await ctx.supabase.rpc("ai_chat_delete", { p_chat: i.chatId });
  if (error) throw fail(error.message, "Could not delete the chat.");
  // the chat is gone either way; a file left behind goes with the workspace, and is logged
  for (const path of data ?? []) {
    if (path.startsWith(`org/${ctx.orgId}/`)) await deleteObject(path).catch((e) => ctx.log.error("a chat file was not removed", { error: e instanceof Error ? e.message : String(e) }));
  }
  return { ok: true };
});

export const setAskModelsAction = withOrgAction(
  { ...MEMBER, input: z.object({ models: z.array(z.string().max(60)).max(30).nullable() }).strict() },
  async (ctx, i) => {
    if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only the owner and admins choose the models.", 403);
    const known = new Set(ASK_MODELS.map((m) => m.id));
    if (i.models?.some((m) => !known.has(m))) throw new AppError("VALIDATION_ERROR", "Unknown model.", 400);
    const { error } = await ctx.supabase.rpc("ai_chat_set_models", { p_org: ctx.orgId, p_models: i.models });
    if (error) throw fail(error.message, "Could not save the models.");
    return { ok: true };
  },
);
