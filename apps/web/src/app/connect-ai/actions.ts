"use server";

import { z } from "zod";
import { AppError, backTo, connectSchema, createLogger, redirectAllowed } from "@growth-os/shared";
import { audit } from "@/lib/api/audit";
import { appUrl, clientFor, hashKey, mcpUrl, newKey } from "@/lib/server-only/ai-apps";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { createClient } from "@/lib/supabase/server";
import { mfaStatusFor } from "@/lib/mfa";

const answerSchema = z
  .object({ request: connectSchema, orgId: z.string().uuid(), rights: z.enum(["look", "prepare", "act"]), timeZone: z.string().max(60) })
  .strict();

/**
 * The person allows an AI app. Everything in the request is checked again here: the page only showed it. The workspace is theirs to
 * choose, and is checked against their own memberships.
 */
export async function allowAppAction(raw: unknown): Promise<{ to: string } | { error: string }> {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) return { error: "That request is not complete. Start again from the app." };
  const { request, orgId, rights, timeZone } = parsed.data;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "You were signed out. Reload this page and sign in again." };

  try {
    const client = await clientFor(request.client_id);
    if (!client || !redirectAllowed(client.redirects, request.redirect_uri)) return { error: "This app could not be checked. Start again from the app." };
    if (request.resource && request.resource.replace(/\/$/, "") !== mcpUrl()) return { error: "The app asked for something other than the Growth OS connection." };
    const { data: role, error: roleError } = await supabase.rpc("my_role", { p_org: orgId });
    if (roleError) throw new Error(roleError.message);
    if (!role) return { error: "You are not in that workspace." };
    if ((await mfaStatusFor(supabase, role)) !== "ok") return { error: "Pass two-factor authentication first, at /security/mfa." };
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

    const code = newKey("code");
    const made = await createAdminClient().rpc("ai_app_connect", {
      p_org: orgId, p_user: user.id, p_client: client.id, p_name: client.name, p_host: client.host, p_rights: rights,
      p_two_factor: aal?.currentLevel === "aal2", p_time_zone: timeZone, p_code: hashKey(code), p_challenge: request.code_challenge, p_redirect: request.redirect_uri,
    });
    if (made.error) {
      if (made.error.code === "42501" || made.error.code === "22023") return { error: made.error.message };
      throw new Error(made.error.message);
    }
    await audit({ userId: user.id, orgId }, "ai_app.connected", { type: "ai_app", id: made.data }, { app: client.name, host: client.host, rights });
    return { to: backTo(request.redirect_uri, { code, state: request.state, iss: appUrl() }) };
  } catch (e) {
    createLogger({ user_id: user.id, org_id: orgId }).error("an AI app could not be connected", { error: e instanceof AppError ? (e.details ?? e.message) : e instanceof Error ? e.message : String(e) });
    return { error: "That did not work. Nothing was connected. Please try again." };
  }
}
