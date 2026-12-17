import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { ChannelsClient } from "@/components/channels/ChannelsClient";
import { connectablePlatforms } from "@/lib/server-only/social";
import type { SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function ChannelsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;

  // Load all social accounts for this org
  const { data: accountsData } = await supabase
    .from("social_accounts")
    .select("*")
    .eq("org_id", org.id)
    .order("created_at", { ascending: true });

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
        subtitle="Manage authorized social accounts, check connection health, and add new distribution endpoints."
      />
      <ChannelsClient
        brands={ctx.brands}
        accounts={accounts}
        canManage={canManage}
        activeBrandId={brand?.id}
        connectable={connectablePlatforms()}
        expiring={expiring}
      />
    </AppShell>
  );
}
