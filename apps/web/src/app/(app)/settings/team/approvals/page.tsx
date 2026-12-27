import { fallbackLevel } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { approvalPlanOn, loadApprovalSteps, loadCustomRoles, loadTeam, loadTeamGroups } from "@/lib/server-only/team";
import { PageHeader } from "@/components/ui/PageHeader";
import { TeamTabs } from "@/components/team/TeamTabs";
import { ApprovalStepsView } from "@/components/team/ApprovalStepsView";

export const dynamic = "force-dynamic";

export default async function ApprovalStepsPage() {
  const ctx = await getAppContext();
  const [steps, members, roles, teams, allowed] = await Promise.all([loadApprovalSteps(ctx), loadTeam(ctx), loadCustomRoles(ctx), loadTeamGroups(ctx), approvalPlanOn(ctx)]);

  return (
    <>
      <PageHeader title="Team &" serifWord="access" subtitle="Who approves a post, and in what order." />
      <TeamTabs active="approvals" />
      <ApprovalStepsView
        key={JSON.stringify(steps)}
        saved={steps}
        people={members
          .filter((m) => m.status === "active")
          .map((m) => ({
            id: m.userId,
            name: m.name || m.email || "Member",
            role: m.role,
            customRoleId: m.customRoleId,
            // Full on Creative Review is what lets someone approve.
            approves: (m.levels.review ?? fallbackLevel(m.role)) === "full" || (m.levels.review === undefined && m.role === "reviewer"),
          }))}
        roles={roles.map((r) => ({ id: r.id, name: r.name }))}
        teams={teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.memberIds }))}
        canManage={ctx.role === "owner" || ctx.role === "admin"}
        allowed={allowed}
      />
    </>
  );
}
