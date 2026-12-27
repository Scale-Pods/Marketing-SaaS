import { getAppContext } from "@/lib/app-context";
import { loadTeam, loadTeamGroups } from "@/lib/server-only/team";
import { PageHeader } from "@/components/ui/PageHeader";
import { TeamTabs } from "@/components/team/TeamTabs";
import { TeamGroupsView } from "@/components/team/TeamGroupsView";

export const dynamic = "force-dynamic";

export default async function TeamGroupsPage() {
  const ctx = await getAppContext();
  const [groups, members] = await Promise.all([loadTeamGroups(ctx), loadTeam(ctx)]);

  return (
    <>
      <PageHeader title="Team &" serifWord="access" subtitle="Group people, such as your editors or designers." />
      <TeamTabs active="teams" />
      <TeamGroupsView
        groups={groups}
        people={members.map((m) => ({ id: m.userId, name: m.name || m.email || "Member", email: m.email }))}
        canManage={ctx.role === "owner" || ctx.role === "admin"}
      />
    </>
  );
}
