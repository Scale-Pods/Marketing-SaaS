import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { PlanPicker } from "@/components/billing/PlanPicker";
import { CreditsCard } from "@/components/billing/CreditsCard";
import { InvoicesTable } from "@/components/billing/InvoicesTable";
import type { CreditLedgerEntry } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const ctx = await getAppContext();
  const { supabase, org } = ctx;

  const [balRes, ledgerRes] = await Promise.all([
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
  ]);

  const balance = balRes.data?.balance ?? 0;
  const entries = (ledgerRes.data ?? []) as CreditLedgerEntry[];

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Credits &"
        serifWord="billing"
        subtitle="Manage your plan, inspect your real-time credit balance, and view past credit movements."
      />
      <div className="space-y-8">
        <CreditsCard balance={balance} entries={entries} />
        <PlanPicker />
        <InvoicesTable />
      </div>
    </AppShell>
  );
}

