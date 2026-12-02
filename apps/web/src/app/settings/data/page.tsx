import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { YourDataView } from "@/components/settings/YourDataView";

export const dynamic = "force-dynamic";

export default async function DataSettingsPage() {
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
        title="Your"
        serifWord="data"
        subtitle="Export a full archive of your workspace data or manage workspace deletion."
      />
      <YourDataView
        workspaceName={ctx.org.name}
        userEmail={ctx.user.email}
      />
    </AppShell>
  );
}
