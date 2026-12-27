import { getAppContext } from "@/lib/app-context";
import { loadOpenWork, loadPastWork } from "@/lib/server-only/planning";
import { loadTeamGroups } from "@/lib/server-only/team";
import { PageHeader } from "@/components/ui/PageHeader";
import { WorkloadView } from "@/components/planning/WorkloadView";

export const dynamic = "force-dynamic";

export default async function WorkloadPage() {
  const ctx = await getAppContext();
  const [open, past, teams] = await Promise.all([loadOpenWork(ctx), loadPastWork(ctx, 90), loadTeamGroups(ctx)]);

  return (
    <>
      <PageHeader title="Team" serifWord="workload" subtitle="Who is carrying what, who has room, and how work has been delivered." />
      {(open.full || past.full) && <p role="note" className="panel !p-3 text-xs text-muted-foreground">There is more work than this page counts at once, so some numbers are low.</p>}
      <WorkloadView
        tickets={[...open.tickets, ...past.done]}
        time={past.time}
        people={open.people}
        teams={teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.memberIds }))}
      />
    </>
  );
}
