import type { CommentAutomation } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { postLabels } from "@/lib/server-only/post-labels";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { AutomationsView, type AutomationAccount, type AutomationPost, type AutomationRuleItem } from "@/components/leads/AutomationsView";

export const dynamic = "force-dynamic";

/** How many recent Instagram posts the builder offers. */
const POST_CHOICES = 50;

export default async function AutomationsPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const [ctx, { from }] = await Promise.all([getAppContext(), searchParams]);
  const { supabase, org, brand } = ctx;

  const noAccess = ctx.features.find((f) => f.feature === "leads")?.level === "none";

  let posts: AutomationPost[] = [];
  let rules: AutomationRuleItem[] = [];
  let linkAccounts: AutomationAccount[] = [];
  let needsReconnect = false;
  let testData = false;

  if (brand && !noAccess) {
    const [accounts, automations] = await Promise.all([
      supabase.from("social_accounts").select("id, platform, provider, status, display_name").eq("org_id", org.id).eq("brand_id", brand.id),
      supabase.from("comment_automations").select("*").eq("org_id", org.id).eq("brand_id", brand.id).order("created_at", { ascending: false }),
    ]);
    // A failed read shows the error page, never an empty screen that looks like "nothing set up".
    const failed = accounts.error ?? automations.error;
    if (failed) throw new Error(`Could not load automations: ${failed.message}`);

    const instagram = (accounts.data ?? []).filter((a) => a.platform === "instagram");
    needsReconnect = instagram.some((a) => a.status === "needs_reconnect");
    testData = instagram.some((a) => a.provider === "fake");
    linkAccounts = instagram.filter((a) => a.status === "active").map((a) => ({ id: a.id, name: a.display_name }));

    let published: { id: string }[] = [];
    if (instagram.length > 0) {
      const { data, error } = await supabase
        .from("scheduled_posts")
        .select("id")
        .eq("org_id", org.id)
        .eq("brand_id", brand.id)
        .eq("status", "published")
        .not("provider_post_id", "is", null)
        .in("social_account_id", instagram.map((a) => a.id))
        .order("published_at", { ascending: false })
        .limit(POST_CHOICES);
      if (error) throw new Error(`Could not load your posts: ${error.message}`);
      published = data ?? [];
    }

    const found = (automations.data ?? []) as CommentAutomation[];
    const labels = await postLabels(supabase, org.id, [...published.map((p) => p.id), ...found.flatMap((a) => (a.scheduled_post_id ? [a.scheduled_post_id] : []))]);
    const label = (id: string) => labels.get(id) ?? "Post without text";

    posts = published.map((p) => ({ id: p.id, label: label(p.id) }));
    rules = found.map((a) => ({
      id: a.id,
      postId: a.scheduled_post_id,
      postLabel: a.scheduled_post_id ? label(a.scheduled_post_id) : a.post_caption?.split("\n")[0] || a.post_url || "Post without text",
      postUrl: a.post_url,
      keywords: a.keywords,
      closeMatches: a.close_matches,
      message: a.message,
      linkUrl: a.link_url,
      publicReply: a.public_reply,
      enabled: a.enabled,
      pausedReason: a.paused_reason,
      syncError: a.sync_error,
    }));
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Comment"
        serifWord="automations"
        subtitle="Send a private message, and an optional public reply, when someone comments a keyword on your post."
      />
      <AutomationsView
        key={brand?.id ?? "none"}
        brands={ctx.brands}
        brandId={brand?.id ?? null}
        noAccess={noAccess}
        posts={posts}
        rules={rules}
        needsReconnect={needsReconnect}
        testData={testData}
        linkAccounts={linkAccounts}
        startFromLink={from === "link"}
      />
    </AppShell>
  );
}
