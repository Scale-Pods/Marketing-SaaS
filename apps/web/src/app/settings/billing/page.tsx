import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { PlanPicker } from "@/components/billing/PlanPicker";
import { CreditsCard } from "@/components/billing/CreditsCard";
import { BuyCreditsSection } from "@/components/billing/BuyCreditsSection";
import { UsageByFeatureCard } from "@/components/billing/UsageByFeatureCard";
import { InvoicesTable } from "@/components/billing/InvoicesTable";
import type { CreditLedgerEntry } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const ctx = await getAppContext();
  const { supabase, org, brands } = ctx;

  const [balRes, ledgerRes, channelsRes, membersRes] = await Promise.all([
    supabase
      .from("credit_balance")
      .select("balance")
      .eq("org_id", org.id)
      .maybeSingle(),
    supabase
      .from("credit_ledger")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("social_accounts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", org.id),
    supabase
      .from("memberships")
      .select("id", { count: "exact", head: true })
      .eq("org_id", org.id)
      .eq("status", "active"),
  ]);

  const balance = balRes.data?.balance ?? 0;
  const entries = (ledgerRes.data ?? []) as CreditLedgerEntry[];

  const currentUsage = {
    brands: brands.length,
    channels: channelsRes.count ?? 0,
    seats: membersRes.count ?? 1,
  };

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Credits &"
        serifWord="billing"
        subtitle="Manage your plan, buy credit packs, inspect your real-time balance, and review usage."
      />
      <div className="space-y-8">
        <CreditsCard balance={balance} entries={entries} />
        <BuyCreditsSection />
        <PlanPicker currentUsage={currentUsage} />
        <UsageByFeatureCard />
        <InvoicesTable />
      </div>
    </AppShell>
  );
}
