import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { AnalyticsView } from "@/components/analytics/AnalyticsView";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const ctx = await getAppContext();

  return (
    <AppShell
      currentOrg={ctx.org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Performance"
        serifWord="analytics"
        subtitle="Track engagement, platform performance, top posts, and AI insights across your channels."
      />
      <AnalyticsView
        brands={ctx.brands}
        defaultBrandId={ctx.brand?.id ?? ctx.brands[0]?.id ?? null}
      />
    </AppShell>
  );
}
