import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Where incoming comments are matched and recorded (`CommentStore` in @growth-os/shared). Needs the service
 * role: used by the webhook route and the worker only. Every read is scoped to the channel's own workspace.
 */
export function supabaseCommentStore(db: SupabaseClient) {
  type Account = { id: string; org_id: string };
  type Comment = { commentId: string; commenterId: string; username: string; text: string; commentedAt: string };

  const must = (error: { message: string } | null, what: string) => {
    if (error) throw new Error(`${what}: ${error.message}`);
  };

  return {
    async automationFor(account: Account, providerPostId: string) {
      const { data, error } = await db
        .from("comment_automations")
        .select("id, keywords, close_matches")
        .eq("org_id", account.org_id)
        .eq("social_account_id", account.id)
        .eq("provider_post_id", providerPostId)
        .eq("enabled", true)
        .limit(1);
      must(error, "load automation");
      const a = data?.[0];
      return a ? { id: a.id as string, keywords: a.keywords as string[], closeMatches: a.close_matches as boolean } : null;
    },

    async isOwnReply(account: Account, commentId: string) {
      const { data, error } = await db.from("leads").select("id").eq("org_id", account.org_id).eq("public_reply_id", commentId).limit(1);
      must(error, "check own reply");
      return (data?.length ?? 0) > 0;
    },

    async keep(account: Account, c: Comment & { postId: string }) {
      const { error } = await db.rpc("record_seen_comment", {
        p_account: account.id,
        p_provider_post_id: c.postId,
        p_comment_id: c.commentId,
        p_commenter_id: c.commenterId,
        p_username: c.username,
        p_text: c.text,
        p_commented_at: c.commentedAt,
      });
      must(error, "list comment");
    },

    async record(automationId: string, c: Comment, keyword: string) {
      const { data, error } = await db.rpc("record_comment", {
        p_automation: automationId,
        p_comment_id: c.commentId,
        p_commenter_id: c.commenterId,
        p_username: c.username,
        p_text: c.text,
        p_keyword: keyword,
        p_commented_at: c.commentedAt,
      });
      must(error, "record comment");
      return (data as string | null) ?? null;
    },
  };
}
