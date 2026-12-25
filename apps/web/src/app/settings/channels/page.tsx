import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { BlogSites } from "@/components/blog/BlogSites";
import { ChannelsClient } from "@/components/channels/ChannelsClient";
import { connectablePlatforms } from "@/lib/server-only/social";
import type { SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function ChannelsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;

  const [{ data: accountsData, error: accountsError }, { data: sites, error: sitesError }, waiting, automations, limit] = await Promise.all([
    supabase.from("social_accounts").select("*").eq("org_id", org.id).order("created_at", { ascending: true }),
    supabase.from("blog_sites").select("id, brand_id, kind, name, url, account_name, status, settings, last_read_at").eq("org_id", org.id).order("created_at", { ascending: true }),
    supabase.from("scheduled_posts").select("social_account_id").eq("org_id", org.id).eq("status", "scheduled").limit(1000),
    supabase.from("comment_automations").select("social_account_id").eq("org_id", org.id).eq("enabled", true),
    supabase.from("plan_limits").select("value").eq("plan_id", org.plan_id).eq("key", "channels").maybeSingle(),
  ]);
  if (sitesError) throw new Error("The connected websites could not be loaded.");
  // An empty list must not look like "nothing connected", and the disconnect warning must not undercount.
  const failed = accountsError ?? waiting.error ?? automations.error ?? limit.error;
  if (failed) throw new Error(`The connected channels could not be loaded: ${failed.message}`);

  const perAccount = (rows: { social_account_id: string }[]) =>
    rows.reduce<Record<string, number>>((counts, r) => ({ ...counts, [r.social_account_id]: (counts[r.social_account_id] ?? 0) + 1 }), {});

  const accounts = (accountsData ?? []) as SocialAccount[];
  const canManage = ctx.role === "owner" || ctx.role === "admin";

  // Logins that cannot renew themselves (LinkedIn standard apps) stop working after about 60 days: warn a week ahead.
  // Only owners and admins can read the expiry dates (database rule); everyone else simply sees no warning.
  const expiring: Record<string, string> = {};
  if (canManage) {
    const { data: logins } = await supabase.from("social_account_credentials").select("social_account_id, expires_at").eq("org_id", org.id);
    const soon = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const platformOf = new Map(accounts.map((a) => [a.id, a.platform]));
    for (const l of logins ?? []) {
      if (l.expires_at && platformOf.get(l.social_account_id) === "linkedin" && new Date(l.expires_at).getTime() < soon) {
        expiring[l.social_account_id] = l.expires_at;
      }
    }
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
        title="Connected"
        serifWord="channels"
        subtitle="The social accounts and websites this workspace can publish to."
      />
      <ChannelsClient
        brands={ctx.brands}
        accounts={accounts}
        canManage={canManage}
        activeBrandId={brand?.id}
        connectable={connectablePlatforms()}
        expiring={expiring}
        waitingPosts={perAccount(waiting.data ?? [])}
        automations={perAccount(automations.data ?? [])}
        channelLimit={limit.data?.value ?? null}
      />
      <BlogSites sites={sites ?? []} brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))} activeBrandId={brand?.id} canManage={canManage} />
    </AppShell>
  );
}
