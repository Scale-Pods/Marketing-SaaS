import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { ManualView } from "@/components/manual/ManualView";

export const dynamic = "force-dynamic";

export default async function ManualPage() {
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
      <PageHeader title="How to use" serifWord="Growth OS" subtitle="What each screen is for, and the steps to use it." />
      <ManualView role={ctx.role} features={ctx.features} />
    </AppShell>
  );
}
