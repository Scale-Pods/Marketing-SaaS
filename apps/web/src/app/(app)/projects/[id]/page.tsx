import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getAppContext } from "@/lib/app-context";
import { loadBoard } from "@/lib/server-only/board";
import { BoardView } from "@/components/board/BoardView";
import { ProjectHeader } from "@/components/projects/ProjectHeader";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ticket?: string }> }) {
  const [ctx, { id }, query] = await Promise.all([getAppContext(), params, searchParams]);
  if (!UUID.test(id)) notFound();
  const level = ctx.features.find((f) => f.feature === "board")?.level ?? "none";
  const board = await loadBoard(ctx, { projectId: id, wanted: Number(query.ticket) });
  // The list is read with the viewer's own session, so only this workspace's projects can be found.
  const project = board.projects.find((p) => p.id === id);
  if (!project) notFound();
  // Who outside the team sees projects is decided by owners and admins, so only they are shown it.
  let clients = null;
  if (ctx.role === "owner" || ctx.role === "admin") {
    const [people, shares] = await Promise.all([
      ctx.supabase.from("client_people").select("id, name, email, accepted_at, removed_at").eq("org_id", ctx.org.id).is("removed_at", null).order("name"),
      ctx.supabase.from("client_projects").select("client_id, project_id").eq("org_id", ctx.org.id),
    ]);
    if (people.error || shares.error) throw new Error("Could not load your clients.");
    clients = people.data.map((c) => ({ id: c.id, name: c.name, email: c.email, joined: c.accepted_at !== null, projectIds: shares.data.filter((s) => s.client_id === c.id).map((s) => s.project_id) }));
  }

  return (
    <div className="space-y-5">
      <Link href="/projects" className="btn-ghost inline-flex min-h-[36px] w-fit items-center gap-1 text-xs">
        <ChevronLeft className="h-4 w-4" /> All projects
      </Link>
      <ProjectHeader
        project={project}
        tasks={board.tickets}
        brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))}
        teams={board.teams}
        people={board.people}
        canManage={level === "full"}
        clients={clients}
      />
      <BoardView
        tickets={board.tickets}
        people={board.people}
        brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))}
        teams={board.teams}
        projects={board.projects.map((p) => ({ id: p.id, name: p.name, brandId: p.brand_id, status: p.status }))}
        activeBrandId={project.brand_id}
        meId={ctx.user.id}
        level={level === "full" ? "full" : level === "edit" ? "edit" : "view"}
        detail={board.detail}
        missing={board.missing}
        full={board.full}
        projectId={project.id}
      />
    </div>
  );
}
