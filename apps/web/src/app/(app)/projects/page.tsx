import { getAppContext } from "@/lib/app-context";
import { BOARD_LIMIT, loadProjects } from "@/lib/server-only/board";
import { loadTeamGroups } from "@/lib/server-only/team";
import { PageHeader } from "@/components/ui/PageHeader";
import { ProjectsView } from "@/components/projects/ProjectsView";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const level = ctx.features.find((f) => f.feature === "board")?.level ?? "none";

  const [projects, teams, people, tickets] = await Promise.all([
    loadProjects(ctx),
    loadTeamGroups(ctx),
    supabase.rpc("board_people", { p_org: org.id }),
    supabase.from("tickets").select("id, parent_id, project_id, status, due_date, progress, estimate_minutes, logged_minutes").eq("org_id", org.id).not("project_id", "is", null).limit(BOARD_LIMIT * 5),
  ]);
  if (people.error || tickets.error) throw new Error("The projects could not be loaded.");

  return (
    <>
      <PageHeader title="Team" serifWord="projects" subtitle="Each piece of work with its brief, its tasks and how far along it is." />
      <ProjectsView
        // the chosen brand's projects, and any whose brand has since been removed
        projects={projects.filter((p) => !brand || p.brand_id === brand.id || p.brand_id === null)}
        tasks={(tickets.data ?? []).map((t) => ({
          id: t.id, parentId: t.parent_id, projectId: t.project_id!, status: t.status, dueDate: t.due_date,
          progress: t.progress, estimateMinutes: t.estimate_minutes, loggedMinutes: t.logged_minutes,
        }))}
        brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))}
        activeBrandId={brand?.id ?? null}
        teams={teams.map((t) => ({ id: t.id, name: t.name }))}
        people={(people.data ?? []).map((p) => ({ userId: p.user_id, name: p.full_name, avatar: p.avatar_url, level: p.level }))}
        canManage={level === "full"}
      />
    </>
  );
}
