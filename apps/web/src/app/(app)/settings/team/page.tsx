import { getAppContext } from "@/lib/app-context";
import { customRolesOn, loadCustomRoles, loadTeam } from "@/lib/server-only/team";
import { PageHeader } from "@/components/ui/PageHeader";
import { TeamList, type InviteRow } from "@/components/team/TeamList";
import { TeamTabs } from "@/components/team/TeamTabs";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const ctx = await getAppContext();
  const { supabase, org } = ctx;

  // Pending invitations are visible to owners and admins only (row-level security); others get an empty list.
  const [members, roles, allowed, invitations, seats] = await Promise.all([
    loadTeam(ctx),
    loadCustomRoles(ctx),
    customRolesOn(ctx),
    supabase.from("invitations").select("id, email, role, custom_role_id, expires_at").eq("org_id", org.id).is("accepted_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
    supabase.from("plan_limits").select("value").eq("plan_id", org.plan_id).eq("key", "seats").maybeSingle(),
  ]);
  const failed = invitations.error ?? seats.error;
  if (failed) throw new Error(`Could not load the team: ${failed.message}`);
  const invites: InviteRow[] = (invitations.data ?? []).map((i) => ({ id: i.id, email: i.email, role: i.role, customRoleId: i.custom_role_id, expiresAt: i.expires_at }));

  return (
    <>
      <PageHeader title="Team &" serifWord="access" subtitle="Who is in this workspace, and which parts of it each person can reach." />
      <TeamTabs active="people" />
      <TeamList
        members={members}
        roles={roles}
        canUseRoles={allowed}
        invites={invites}
        canManage={ctx.role === "owner" || ctx.role === "admin"}
        isOwner={ctx.role === "owner"}
        seatLimit={seats.data?.value ?? null}
      />
    </>
  );
}
