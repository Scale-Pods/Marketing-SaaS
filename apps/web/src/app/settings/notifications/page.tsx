import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { NotificationSettingsView } from "@/components/notifications/NotificationSettingsView";

export const dynamic = "force-dynamic";

export default async function NotificationSettingsPage() {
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
        title="Notification"
        serifWord="settings"
        subtitle="Manage how you receive alerts across reviews, publishing, credits, and trends."
      />
      <NotificationSettingsView />
    </AppShell>
  );
}
