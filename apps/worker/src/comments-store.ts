import type { SupabaseClient } from "@supabase/supabase-js";
import type { CommentsAccount, CommentsStore, SendContext } from "./comments";

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** Sending storage using the service role. Every read is scoped to one lead or automation and its workspace. */
export function supabaseCommentsStore(db: SupabaseClient): CommentsStore {
  async function accountAndOrg(accountId: string, orgId: string) {
    const [{ data: account, error: aErr }, { data: org, error: oErr }] = await Promise.all([
      db.from("social_accounts").select("id, org_id, provider, provider_account_id, platform, status").eq("id", accountId).eq("org_id", orgId).maybeSingle(),
      db.from("organizations").select("status").eq("id", orgId).maybeSingle(),
    ]);
    must(aErr, "load account");
    must(oErr, "load organization");
    return account ? { account: account as CommentsAccount, orgActive: org?.status === "active" } : null;
  }

  return {
    async loadSend(leadId) {
      const { data: lead, error } = await db
        .from("leads")
        .select("id, org_id, social_account_id, automation_id, provider_comment_id, dm_status")
        .eq("id", leadId)
        .maybeSingle();
      must(error, "load lead");
      if (!lead) return null;
      const found = await accountAndOrg(lead.social_account_id, lead.org_id);
      if (!found) return null;
      let automation: SendContext["automation"] = null;
      if (lead.automation_id) {
        const { data, error: autoErr } = await db
          .from("comment_automations")
          .select("message, link_url, public_reply, enabled, paused_reason")
          .eq("id", lead.automation_id)
          .eq("org_id", lead.org_id)
          .maybeSingle();
        must(autoErr, "load automation");
        automation = data as SendContext["automation"];
      }
      return { lead, automation, ...found };
    },

    async finishLead(leadId, r) {
      const { error } = await db.rpc("finish_lead", {
        p_lead: leadId,
        p_outcome: r.outcome,
        p_message_id: r.messageId ?? null,
        p_error: r.error ?? null,
        p_retry_seconds: r.retrySeconds ?? null,
      });
      must(error, "finish lead");
    },

    async savePublicReply(leadId, status, replyId) {
      const { error } = await db.from("leads").update({ public_reply_status: status, public_reply_id: replyId }).eq("id", leadId);
      must(error, "save public reply");
    },

    async flagReconnect(accountId) {
      const { error } = await db
        .from("social_accounts")
        .update({ status: "needs_reconnect", last_checked_at: new Date().toISOString() })
        .eq("id", accountId)
        .eq("status", "active");
      must(error, "flag channel");
    },

    async loadSync(automationId) {
      const { data: a, error } = await db
        .from("comment_automations")
        .select("id, org_id, social_account_id, provider_post_id, enabled, sync_started_at")
        .eq("id", automationId)
        .maybeSingle();
      must(error, "load automation");
      if (!a) return null;
      const found = await accountAndOrg(a.social_account_id, a.org_id);
      if (!found) return null;
      return { automation: { id: a.id, provider_post_id: a.provider_post_id, running: a.sync_started_at !== null, enabled: a.enabled }, ...found };
    },

    async finishSync(automationId, message) {
      const { error } = await db.rpc("finish_comment_sync", { p_automation: automationId, p_error: message });
      must(error, "finish comment sync");
    },
  };
}
