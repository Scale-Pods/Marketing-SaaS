"use server";

import { z } from "zod";
import { SUPPORT_LIMITS } from "@growth-os/shared";
import { withOrgAction, type ActionResult } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { supportError } from "@/lib/server-only/help";
import { createClient } from "@/lib/supabase/server";

const EVERYONE = { feature: "brand", level: "none" } as const;

const rating = z.object({ answerId: z.string().uuid(), helpful: z.boolean() }).strict();
const request = z
  .object({ message: z.string().trim().min(1).max(SUPPORT_LIMITS.maxMessageChars), conversationId: z.string().uuid().nullish() })
  .strict();

const rate = withOrgAction({ ...EVERYONE, input: rating }, async (ctx, i) => {
  const { error } = await ctx.supabase.rpc("support_rate", { p_answer: i.answerId, p_helpful: i.helpful });
  if (error) throw supportError(error.message, "Could not save your answer.");
  return {};
});

const save = (kind: "contact" | "feedback") =>
  withOrgAction({ ...EVERYONE, input: request }, async (ctx, i) => {
    const { error } = await createAdminClient().rpc("support_request", {
      p_org: ctx.orgId,
      p_user: ctx.user.id,
      p_kind: kind,
      p_email: ctx.user.email ?? "",
      p_message: i.message,
      p_conversation: i.conversationId ?? null,
      p_daily_limit: SUPPORT_LIMITS.requestsPerDay,
    });
    if (error) throw supportError(error.message, "Could not save your message.");
    return {};
  });

const contact = save("contact");
const feedback = save("feedback");

export async function rateAnswer(input: { answerId: string; helpful: boolean }): Promise<ActionResult<object>> {
  return rate(input);
}

export async function saveContactRequest(input: { message: string; conversationId?: string | null }): Promise<ActionResult<object>> {
  return contact(input);
}

/** The Help page is public. Feedback from a signed-in person is also kept; a visitor's goes by their own email only. */
export async function saveFeedback(input: { message: string }): Promise<ActionResult<{ saved: boolean }>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: true, data: { saved: false } };
  const res = await feedback(input);
  return res.ok ? { ok: true, data: { saved: true } } : res;
}
