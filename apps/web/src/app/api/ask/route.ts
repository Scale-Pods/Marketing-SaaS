import { cookies } from "next/headers";
import { z } from "zod";
import {
  ASK_LIMITS, AppError, CREDIT_DEFAULTS, askModel, askSendSchema, canAsk, levelFor, todayIn,
} from "@growth-os/shared";
import { answerQuestion, askSystemPrompt } from "@growth-os/ai";
import { withOrg } from "@/lib/api/with-org";
import { askChoices, askEngine, askModerator, askStore, readChat, readNewFiles, type Earlier } from "@/lib/server-only/ask";
import { suggestionsFor } from "@/lib/server-only/ask-actions";
import { lookupSays, lookupsFor } from "@/lib/server-only/ask-tools";

export const maxDuration = 300;

/** Membership is the door; who may spend credits is checked here and again in the database. */
const MEMBER = { feature: "brand", level: "none" } as const;

/**
 * Ask a question. The reply is one JSON object per line: start, then pieces of text and what is being looked at, then
 * done (with what was saved and charged), or an error in plain words.
 */
export const POST = withOrg({ ...MEMBER, input: askSendSchema }, async (ctx, i) => {
  if (!canAsk(ctx.role)) throw new AppError("FORBIDDEN", "Viewers cannot use Ask AI. An owner or admin can change your role in Team & access.", 403);
  const choices = await askChoices(ctx.supabase, ctx.orgId);
  const model = askModel(i.model);
  const rates = choices.rates.get(i.model);
  if (!model || !rates || !choices.models.some((m) => m.id === i.model)) throw new AppError("VALIDATION_ERROR", "That model is not available. Choose another.", 400);
  const level = levelFor(model, i.level);
  const engine = askEngine(model.provider);
  const moderator = askModerator();

  const wantedBrand = (await cookies()).get("active_brand_id")?.value;
  const [org, brands, profile, levels, earlier, files] = await Promise.all([
    ctx.supabase.from("organizations").select("name").eq("id", ctx.orgId).single(),
    ctx.supabase.from("brands").select("id, name").eq("org_id", ctx.orgId).order("created_at"),
    ctx.supabase.from("profiles").select("full_name").eq("id", ctx.user.id).maybeSingle(),
    ctx.supabase.rpc("my_feature_levels", { p_org: ctx.orgId }),
    i.chatId ? readChat(ctx, i.chatId) : Promise.resolve<Earlier>({ history: [], files: [], projectId: i.projectId ?? null }),
    readNewFiles(ctx.orgId, i.files),
  ]);
  const failed = org.error ?? brands.error ?? levels.error;
  if (failed || !org.data) throw new AppError("INTERNAL_ERROR", "Could not read the workspace.", 500, failed?.message);
  const brand = brands.data?.find((b) => b.id === wantedBrand) ?? brands.data?.[0] ?? null;
  const access = new Map((levels.data ?? []).map((f) => [f.feature, f.level]));

  const chars = earlier.history.reduce((n, t) => n + t.text.length, 0) + i.message.length;
  if (chars > ASK_LIMITS.maxChatChars) throw new AppError("VALIDATION_ERROR", "This chat has become very long. Start a new one; the old one stays.", 400);
  const bytes = [...earlier.files, ...files].reduce((n, f) => n + f.size, 0);
  if (bytes > ASK_LIMITS.maxChatFileBytes) throw new AppError("VALIDATION_ERROR", "The files in this chat are too large together. Start a new chat, or attach smaller ones.", 413);

  let projectName: string | null = null;
  if (earlier.projectId && (access.get("board") ?? 0) >= 1) {
    const project = await ctx.supabase.from("projects").select("name").eq("org_id", ctx.orgId).eq("id", earlier.projectId).maybeSingle();
    if (project.error) throw new AppError("INTERNAL_ERROR", "Could not read the project.", 500, project.error.message);
    projectName = project.data?.name ?? null;
  }

  const now = todayIn(i.timeZone);
  const lookups = lookupsFor(access);
  const suggestions = suggestionsFor(access);
  const lookupContext = { supabase: ctx.supabase, orgId: ctx.orgId, userId: ctx.user.id, brandId: brand?.id ?? null, today: now.date, timeZone: now.timeZone, levels: access, said: [...earlier.history.filter((t) => t.role === "user").map((t) => t.text), i.message].join("\n") };
  const store = askStore({ orgId: ctx.orgId, userId: ctx.user.id, brandId: brand?.id ?? null }, { ...i, level }, files, CREDIT_DEFAULTS.CREDITS_PER_USD, (what, detail) => ctx.log.error(`ask: ${what}`, { error: detail }));
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // A closed window stops the sending, never the accounting.
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          ctx.log.info("ask: the reader went away");
        }
      };
      try {
        const answer = await answerQuestion({
          engine,
          moderator,
          store,
          rates,
          model: model.id,
          level,
          system: askSystemPrompt({
            today: now.date,
            timeZone: now.timeZone,
            role: ctx.role,
            personName: profile.data?.full_name ?? "",
            workspaceName: org.data.name,
            brandName: brand?.name ?? null,
            projectName,
            canRead: lookups.canRead,
            canSuggest: suggestions.board,
            canRunJourney: suggestions.journey,
          }),
          tools: [...lookups.tools, ...suggestions.tools],
          history: [...earlier.history, { role: "user", text: i.message, files: files.map((f) => ({ name: f.name, contentType: f.contentType, base64: f.base64 })) }],
          files: [...earlier.files, ...files],
          runTool: (call) => (suggestions.has(call.name) ? suggestions.run({ ...lookupContext, held: store.held(), projectId: earlier.projectId }, call) : lookups.run({ ...lookupContext, held: store.held() }, call)),
          onStart: (ids) => send({ type: "start", ...ids }),
          onText: (text) => send({ type: "text", text }),
          onLookup: (name) => send({ type: "lookup", says: lookupSays(name) }),
          onError: (what, detail) => ctx.log.error(`ask: ${what}`, { error: detail, model: model.id }),
        });
        send({ type: "done", status: answer.status, body: answer.body, problem: answer.problem, lookups: answer.lookups, credits: answer.credits, cards: answer.proposals.length });
      } catch (e) {
        const known = e instanceof AppError;
        if (!known || e.statusCode >= 500) ctx.log.error("ask failed", { error: e instanceof Error ? e.message : String(e), reason: known ? JSON.stringify(e.details ?? null) : undefined });
        send({ type: "error", message: known ? e.message : "Something went wrong. Please try again." });
      }
      try {
        controller.close();
      } catch {
        // already closed by the reader going away
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
});

/** The messages of one of the person's own chats. */
export const GET = withOrg({ ...MEMBER, input: z.object({ chatId: z.string().uuid() }).strict() }, async (ctx, i) => {
  const [messages, files, cards] = await Promise.all([
    ctx.supabase.from("ai_chat_messages").select("id, role, status, body, model, level, lookups, problem, credits, created_at").eq("org_id", ctx.orgId).eq("chat_id", i.chatId).order("seq").limit(400),
    ctx.supabase.from("ai_chat_files").select("message_id, name, content_type").eq("org_id", ctx.orgId).eq("chat_id", i.chatId).order("created_at"),
    ctx.supabase.from("ai_chat_actions").select("id, message_id, kind, show, status, ticket_number, result").eq("org_id", ctx.orgId).eq("chat_id", i.chatId).order("seq"),
  ]);
  const failed = messages.error ?? files.error ?? cards.error;
  if (failed) throw new AppError("INTERNAL_ERROR", "Could not load the chat.", 500, failed.message);
  return {
    messages: (messages.data ?? []).map((m) => ({
      ...m,
      files: (files.data ?? []).filter((f) => f.message_id === m.id).map((f) => ({ name: f.name, contentType: f.content_type })),
      cards: (cards.data ?? []).filter((c) => c.message_id === m.id).map((c) => ({ id: c.id, kind: c.kind, show: c.show, status: c.status, ticketNumber: c.ticket_number, result: c.result })),
    })),
  };
});
