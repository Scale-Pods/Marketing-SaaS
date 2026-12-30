import { readBoardView } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { loadBoard } from "@/lib/server-only/board";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { BoardView } from "@/components/board/BoardView";

export const dynamic = "force-dynamic";

export default async function BoardPage({ searchParams }: { searchParams: Promise<{ ticket?: string }> }) {
  const ctx = await getAppContext();
  const { brand } = ctx;
  const level = ctx.features.find((f) => f.feature === "board")?.level ?? "none";

  let content: React.ReactNode = <EmptyState title="You do not have access to the board" hint="An owner or admin can give it to you in Team & access." />;
  if (level !== "none") {
    // The task named in the address, so it can be shared and notices can point at it.
    const board = await loadBoard(ctx, { wanted: Number((await searchParams).ticket) });
    // The person's own saved views; the database shows nobody else's.
    const views = await ctx.supabase.from("board_views").select("id, name, settings").eq("org_id", ctx.org.id).order("name").limit(30);
    if (views.error) throw new Error(`Could not load your saved views: ${views.error.message}`);
    content = (
      <BoardView
        tickets={board.tickets}
        people={board.people}
        brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))}
        teams={board.teams}
        projects={board.projects.map((p) => ({ id: p.id, name: p.name, brandId: p.brand_id, status: p.status }))}
        activeBrandId={brand?.id ?? null}
        meId={ctx.user.id}
        level={level === "full" ? "full" : level === "edit" ? "edit" : "view"}
        detail={board.detail}
        missing={board.missing}
        full={board.full}
        savedViews={views.data.map((v) => ({ id: v.id, name: v.name, settings: readBoardView(v.settings) }))}
      />
    );
  }

  return (
    <>
      <PageHeader title="Team" serifWord="board" subtitle="Everything the team is working on. Finished work goes to the reviewer before it counts as done." />
      {content}
    </>
  );
}
