"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { AppError, ASK_MODELS, askActionSchema, canAsk, isJourneyAction, todayIn, type AskActionResult } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { withOrgAction, type OrgContext } from "@/lib/api/with-org";
import { askError } from "@/lib/server-only/ask";
import { runJourneyAction } from "@/lib/server-only/journey-actions";
import { deleteObject } from "@/lib/server-only/r2";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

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

/**
 * The button on a card. A board card is carried out by the database, a journey card by the same server actions as the screens'
 * own buttons: both as this person, with this person's rights, and once.
 */
export const confirmAskActionAction = withOrgAction({ ...MEMBER, input: askActionSchema.extend({ timeZone: z.string().max(60).optional() }) }, async (ctx, i) => {
  // RLS: only the person's own cards are visible here.
  const { data: card } = await ctx.supabase.from("ai_chat_actions").select("kind").eq("org_id", ctx.orgId).eq("id", i.actionId).maybeSingle();
  if (card && isJourneyAction(card.kind)) return { ticketNumber: null, result: await pressJourney(ctx, i.actionId, i.timeZone) };
  const { data, error } = await ctx.supabase.rpc("ai_chat_action_confirm", { p_action: i.actionId });
  if (error) {
    if (error.code === "42501") throw new AppError("FORBIDDEN", error.message, 403);
    if (error.code === "P0002") throw new AppError("NOT_FOUND", "That card or task was not found.", 404);
    if (error.code === "22023" || error.code === "P0001" || error.code === "23514") throw new AppError("VALIDATION_ERROR", error.message, 400);
    ctx.log.error("a card could not be carried out", { error: error.message, code: error.code });
    throw new AppError("INTERNAL_ERROR", "That did not work. Nothing was changed. Please try again.", 500);
  }
  revalidatePath("/board");
  return { ticketNumber: data, result: null };
});

async function pressJourney(ctx: OrgContext, actionId: string, timeZone: string | undefined): Promise<AskActionResult> {
  if (!canAsk(ctx.role)) throw new AppError("FORBIDDEN", "Viewers cannot do this.", 403);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ai_chat_action_claim", { p_action: actionId, p_user: ctx.user.id });
  const claimed = data?.[0];
  if (error || !claimed) {
    if (error?.code === "22023") throw new AppError("VALIDATION_ERROR", error.message, 409);
    if (error && error.code !== "P0002") ctx.log.error("a card could not be claimed", { error: error.message });
    throw new AppError("NOT_FOUND", "That card was not found.", 404);
  }
  const settle = async (result: AskActionResult | null) => {
    const saved = await admin.rpc("ai_chat_action_settle", { p_action: actionId, p_user: ctx.user.id, p_result: result as Json });
    if (saved.error) ctx.log.error("a card could not be settled", { action_id: actionId, done: result !== null, error: saved.error.message });
  };
  try {
    const now = todayIn(timeZone ?? "UTC");
    const result = await runJourneyAction({ supabase: ctx.supabase, orgId: ctx.orgId, userId: ctx.user.id, brandId: null, today: now.date, timeZone: now.timeZone }, claimed.kind, claimed.params);
    await settle(result);
    return result;
  } catch (e) {
    // It did not happen, so the card can be pressed again.
    await settle(null);
    throw e;
  }
}

export const dismissAskActionAction = withOrgAction({ ...MEMBER, input: askActionSchema }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("ai_chat_action_dismiss", { p_action: i.actionId });
  if (error) throw fail(error.message, "Could not dismiss the card.");
  return { ok: true };
});
