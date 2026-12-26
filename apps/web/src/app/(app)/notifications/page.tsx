import { getAppContext } from "@/lib/app-context";
import { PageHeader } from "@/components/ui/PageHeader";
import { NotificationsView } from "@/components/notifications/NotificationsView";
import type { NotificationRow } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const ctx = await getAppContext();
  const { supabase, org, user } = ctx;

  const { data } = await supabase
    .from("notifications")
    .select("*")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);

  const notifications = (data ?? []) as NotificationRow[];

  return (
    <>
      <PageHeader
        title="Your"
        serifWord="notifications"
        subtitle="Stay on top of review assignments, approvals, published posts, credit alerts, and trend spikes."
      />
      <NotificationsView notifications={notifications} />
    </>
  );
}
