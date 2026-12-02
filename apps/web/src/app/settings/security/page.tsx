import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { AuditLogView } from "@/components/settings/AuditLogView";
import type { AuditLog } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function SecuritySettingsPage() {
  const ctx = await getAppContext();
  const { supabase, org, role } = ctx;
  const canView = role === "owner" || role === "admin";

  let logs: AuditLog[] = [];
  const actorsById: Record<string, { name: string; email: string }> = {};

  if (canView) {
    const { data } = await supabase
      .from("audit_log")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(200);

    logs = (data ?? []) as AuditLog[];
    const actorIds = Array.from(
      new Set(logs.map((l) => l.actor_id).filter((x): x is string => Boolean(x))),
    );

    if (actorIds.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name, email")
        .in("id", actorIds);

      for (const p of profiles ?? []) {
        actorsById[p.id] = {
          name: p.full_name ?? "",
          email: p.email ?? "",
        };
      }
    }
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={role}
      features={ctx.features}
    >
      <PageHeader
        title="Security &"
        serifWord="audit log"
        subtitle="Review workspace sign-ins, role changes, invites, plan updates, and publishing events."
      />
      <AuditLogView canView={canView} logs={logs} actorsById={actorsById} />
    </AppShell>
  );
}
