import { getAppContext } from "@/lib/app-context";
import { customRolesOn, loadCustomRoles, loadTeam } from "@/lib/server-only/team";
import { PageHeader } from "@/components/ui/PageHeader";
import { TeamTabs } from "@/components/team/TeamTabs";
import { RolesView } from "@/components/team/RolesView";

export const dynamic = "force-dynamic";

export default async function RolesPage() {
  const ctx = await getAppContext();
  const [roles, members, allowed] = await Promise.all([loadCustomRoles(ctx), loadTeam(ctx), customRolesOn(ctx)]);
  const used: Record<string, number> = {};
  for (const m of members) if (m.customRoleId) used[m.customRoleId] = (used[m.customRoleId] ?? 0) + 1;

  return (
    <>
      <PageHeader title="Team &" serifWord="access" subtitle="Roles you make for your own team: what each one can reach." />
      <TeamTabs active="roles" />
      <RolesView roles={roles} used={used} canManage={ctx.role === "owner" || ctx.role === "admin"} allowed={allowed} />
    </>
  );
}
