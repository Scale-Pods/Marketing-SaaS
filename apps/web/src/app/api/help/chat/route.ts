import { z } from "zod";
import { AppError, SUPPORT_LIMITS, SUPPORT_MODEL, helpKnowledge, helpScreensFor } from "@growth-os/shared";
import { answerSupportQuestion, describeHelpPlans, helpSystemPrompt, helpUserMessage, type ChatTurn } from "@growth-os/ai";
import { withOrg } from "@/lib/api/with-org";
import { chatCosts, chatProvider, featureLevels, helpPlans, helpStatus, screenButtons, screenLabelFor, supportBudget } from "@/lib/server-only/help";

export const maxDuration = 60;

const ask = z
  .object({
    question: z.string().trim().min(1).max(SUPPORT_LIMITS.maxQuestionChars),
    conversationId: z.string().uuid().nullish(),
    path: z.string().max(200).optional(),
  })
  .strict();

/** Membership is all it takes: everyone in a workspace may ask for help. */
const EVERYONE = { feature: "brand", level: "none" } as const;

/**
 * Ask a question. The reply is one JSON object per line: start, then pieces of text, then the screen buttons (or an
 * error in plain words).
 */
export const POST = withOrg({ ...EVERYONE, input: ask }, async (ctx, i) => {
  const provider = chatProvider();
  const features = await featureLevels(ctx);

  let history: ChatTurn[] = [];
  if (i.conversationId) {
    const { data, error } = await ctx.supabase
      .from("support_messages")
      .select("role, status, body")
      .eq("org_id", ctx.orgId)
      .eq("conversation_id", i.conversationId)
      .eq("status", "done")
      .order("seq", { ascending: false })
      .limit(SUPPORT_LIMITS.historyMessages);
    if (error) throw new AppError("INTERNAL_ERROR", "Could not load the conversation.", 500, error.message);
    history = (data ?? []).reverse().map((m) => ({ role: m.role, text: m.body }));
  }

  const [plans, status] = await Promise.all([helpPlans(ctx), helpStatus(ctx, features, ctx.log)]);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // A closed window stops the sending, never the accounting.
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          ctx.log.info("help assistant: the reader went away");
        }
      };
      try {
        const answer = await answerSupportQuestion({
          provider,
          costs: chatCosts(),
          budget: supportBudget({ orgId: ctx.orgId, userId: ctx.user.id }, i.question, i.conversationId ?? null),
          model: SUPPORT_MODEL,
          system: helpSystemPrompt(helpKnowledge(ctx.role, features), describeHelpPlans(plans)),
          history,
          user: helpUserMessage({ status, screenLabel: screenLabelFor(i.path), question: i.question }),
          allowedScreens: helpScreensFor(ctx.role, features).map((s) => s.id),
          onStart: (ids) => send({ type: "start", ...ids }),
          onText: (text) => send({ type: "text", text }),
        });
        // a button to the screen they are already on would do nothing
        send({ type: "done", screens: screenButtons(answer.screens, ctx.role, features).filter((s) => s.href !== i.path) });
      } catch (e) {
        const known = e instanceof AppError;
        if (!known || e.statusCode >= 500) {
          ctx.log.error("help assistant failed", { error: e instanceof Error ? e.message : String(e), reason: known ? JSON.stringify(e.details ?? null) : undefined });
        }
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

/** The messages of one of the person's own conversations, to show them again after moving between screens. */
export const GET = withOrg({ ...EVERYONE, input: z.object({ conversationId: z.string().uuid() }).strict() }, async (ctx, i) => {
  const [{ data, error }, features] = await Promise.all([
    ctx.supabase
      .from("support_messages")
      .select("id, role, status, body, screens, helpful")
      .eq("org_id", ctx.orgId)
      .eq("conversation_id", i.conversationId)
      .eq("status", "done")
      .order("seq", { ascending: false })
      .limit(40),
    featureLevels(ctx),
  ]);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not load the conversation.", 500, error.message);
  return {
    messages: (data ?? []).reverse().map((m) => ({ id: m.id, role: m.role, body: m.body, helpful: m.helpful, screens: screenButtons(m.screens, ctx.role, features) })),
  };
});
