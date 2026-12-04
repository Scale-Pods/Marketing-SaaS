import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnalyticsAccount, AnalyticsPost, AnalyticsStore } from "./analytics";

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** Analytics storage using the service role. Every read is scoped to one channel and its own workspace. */
export function supabaseAnalyticsStore(db: SupabaseClient): AnalyticsStore {
  return {
    async loadAccount(accountId) {
      const { data: account, error } = await db
        .from("social_accounts")
        .select("id, org_id, brand_id, provider, provider_account_id, platform, status")
        .eq("id", accountId)
        .maybeSingle();
      must(error, "load account");
      if (!account) return null;
      const [{ data: state, error: sErr }, { data: org, error: oErr }] = await Promise.all([
        db.from("analytics_sync_state").select("status").eq("social_account_id", account.id).eq("org_id", account.org_id).maybeSingle(),
        db.from("organizations").select("status").eq("id", account.org_id).maybeSingle(),
      ]);
      must(sErr, "load sync state");
      must(oErr, "load organization");
      return { account: account as AnalyticsAccount, syncRunning: state?.status === "running", orgActive: org?.status === "active" };
    },

    async publishedPosts(account, since, limit) {
      const { data, error } = await db
        .from("scheduled_posts")
        .select("id, provider_post_id, published_at")
        .eq("org_id", account.org_id)
        .eq("social_account_id", account.id)
        .eq("status", "published")
        .not("provider_post_id", "is", null)
        .gte("published_at", since.toISOString())
        .order("published_at", { ascending: false })
        .limit(limit);
      must(error, "load published posts");
      return (data ?? []) as AnalyticsPost[];
    },

    async saveMetrics(rows) {
      // one row per provider post, or the database refuses the whole batch
      const unique = [...new Map(rows.map((r) => [r.provider_post_id, r])).values()];
      const { error } = await db.from("post_analytics").upsert(unique, { onConflict: "org_id,provider_post_id" });
      must(error, "save post numbers");
    },

    async flagReconnect(accountId) {
      const { error } = await db
        .from("social_accounts")
        .update({ status: "needs_reconnect", last_checked_at: new Date().toISOString() })
        .eq("id", accountId)
        .eq("status", "active");
      must(error, "flag channel");
    },

    async finish(accountId, ok, posts, message) {
      const { error } = await db.rpc("finish_analytics_sync", { p_account: accountId, p_ok: ok, p_posts: posts, p_error: message });
      must(error, "finish analytics sync");
    },
  };
}
