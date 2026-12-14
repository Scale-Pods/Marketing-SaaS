import { format } from "date-fns";
import { createLogger } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { PlanPicker } from "@/components/billing/PlanPicker";
import { CreditsCard } from "@/components/billing/CreditsCard";
import { UsageByFeatureCard, type FeatureUsageRow } from "@/components/billing/UsageByFeatureCard";
import { InvoicesTable, type InvoiceRow } from "@/components/billing/InvoicesTable";
import { buildPlanViews, formatMoney, type PlanView, type SubscriptionView } from "@/components/billing/plan-view";
import type { CreditLedgerEntry } from "@growth-os/db";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = {
  "research.run": "Research",
  "strategy.generate": "Strategy",
  "studio.brief": "AI Studio",
  "studio.generate": "AI Studio",
  "carousel.generate": "Carousel Studio",
  "video.generate": "Video Studio",
  "alerts.run": "Trend Alerts",
};

const log = createLogger({ service: "web", route: "settings-billing" });

function featureLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.split(".")[0]?.replace(/^./, (c) => c.toUpperCase()) ?? "Other";
}

export default async function BillingPage() {
  const ctx = await getAppContext();
  const { supabase, org, brands } = ctx;
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();

  const brandIds = brands.map((b) => b.id);
  const connectionsCountPromise =
    brandIds.length > 0
      ? supabase
          .from("social_connections" as never)
          .select("id", { count: "exact", head: true })
          .in("brand_id", brandIds)
          .neq("status", "disconnected")
      : Promise.resolve({ count: 0, error: null });

  const [balRes, ledgerRes, channelsRes, oauthChannelsRes, membersRes, plansRes, limitsRes, subRes, invoicesRes, usageRes] = await Promise.all([
    supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle(),
    supabase.from("credit_ledger").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(25),
    supabase.from("social_accounts").select("id", { count: "exact", head: true }).eq("org_id", org.id).neq("status", "disconnected"),
    connectionsCountPromise,
    supabase.from("memberships").select("id", { count: "exact", head: true }).eq("org_id", org.id).in("status", ["active", "invited"]),
    supabase.from("plans").select("*").order("sort_order"),
    supabase.from("plan_limits").select("plan_id, key, value").in("key", ["brands", "channels", "seats", "credits_month"]),
    supabase.from("subscriptions").select("*").eq("org_id", org.id).maybeSingle(),
    supabase.from("invoices").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(24),
    supabase.from("ai_usage").select("credits, job_id").eq("org_id", org.id).gte("created_at", monthStart).limit(2000),
  ]);

  if (oauthChannelsRes.error) {
    log.error("social_connections count failed", {
      code: oauthChannelsRes.error.code,
      message: oauthChannelsRes.error.message,
      orgId: org.id,
    });
  }

  const balance = balRes.data?.balance ?? 0;
  const entries = (ledgerRes.data ?? []) as CreditLedgerEntry[];

  const plans: PlanView[] = buildPlanViews(plansRes.data ?? [], limitsRes.data ?? []);

  const sub = subRes.data;
  const subscription: SubscriptionView | null = sub
    ? {
        status: sub.status,
        planId: sub.plan_id,
        interval: sub.billing_interval,
        periodEnd: sub.current_period_end,
        graceEndsAt: sub.grace_ends_at,
        cancelRequested: sub.cancel_requested,
      }
    : null;

  const invoices: InvoiceRow[] = (invoicesRes.data ?? []).map((i) => ({
    id: i.provider_invoice_id,
    date: format(new Date(i.paid_at ?? i.created_at), "MMM d, yyyy"),
    amount: formatMoney(i.amount_minor, i.currency),
    status: i.status === "paid" ? "Paid" : i.status === "failed" ? "Failed" : i.status === "void" ? "Void" : "Issued",
  }));

  // Credits spent this month by tool: usage rows know their job, jobs know their kind.
  const usageRows = usageRes.data ?? [];
  const jobIds = [...new Set(usageRows.map((u) => u.job_id).filter((id): id is string => Boolean(id)))];
  const kindByJob = new Map<string, string>();
  if (jobIds.length > 0) {
    const jobsRes = await supabase.from("jobs").select("id, kind").eq("org_id", org.id).in("id", jobIds.slice(0, 500));
    for (const j of jobsRes.data ?? []) kindByJob.set(j.id, j.kind);
  }
  const byFeature = new Map<string, number>();
  for (const u of usageRows) {
    const label = u.job_id && kindByJob.has(u.job_id) ? featureLabel(kindByJob.get(u.job_id)!) : "Other";
    byFeature.set(label, (byFeature.get(label) ?? 0) + u.credits);
  }
  const usage: FeatureUsageRow[] = [...byFeature.entries()].map(([feature, credits]) => ({ feature, credits })).sort((a, b) => b.credits - a.credits);

  const currentUsage = {
    brands: brands.length,
    channels: (channelsRes.count ?? 0) + (oauthChannelsRes.count ?? 0),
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
        subtitle="Manage your plan, inspect your real-time balance, and review usage."
      />
      <div className="space-y-8">
        <CreditsCard balance={balance} entries={entries} />
        <PlanPicker
          allPlans={plans}
          currentPlanId={org.plan_id}
          trialEndsAt={org.trial_ends_at}
          subscription={subscription}
          currentUsage={currentUsage}
          canManage={ctx.role === "owner"}
        />
        <UsageByFeatureCard usage={usage} />
        <InvoicesTable invoices={invoices} />
      </div>
    </AppShell>
  );
}
