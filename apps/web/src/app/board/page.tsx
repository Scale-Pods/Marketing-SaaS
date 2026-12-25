import type { Ticket, TicketActivity, TicketAttachment, TicketComment } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { BoardView } from "@/components/board/BoardView";
import type { TicketDetail } from "@/components/board/types";

export const dynamic = "force-dynamic";

const LIMIT = 1000;

export default async function BoardPage({ searchParams }: { searchParams: Promise<{ ticket?: string }> }) {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const level = ctx.features.find((f) => f.feature === "board")?.level ?? "none";

  let content: React.ReactNode = <EmptyState title="You do not have access to the board" hint="An owner or admin can give it to you in Team & access." />;
  if (level !== "none") {
    // With a brand chosen, its tasks and the ones that belong to no brand.
    let query = supabase.from("tickets").select("*").eq("org_id", org.id);
    if (brand) query = query.or(`brand_id.eq.${brand.id},brand_id.is.null`);
    const [ticketsRes, peopleRes] = await Promise.all([query.order("updated_at", { ascending: false }).limit(LIMIT), supabase.rpc("board_people", { p_org: org.id })]);
    // An empty board would read as "there is no work".
    if (ticketsRes.error || peopleRes.error) throw new Error("The board could not be loaded.");
    const rows = (ticketsRes.data ?? []) as Ticket[];

    // The task named in the address, so it can be shared and notices can point at it.
    const wanted = Number((await searchParams).ticket);
    let detail: TicketDetail | null = null;
    let missing = false;
    if (Number.isInteger(wanted) && wanted > 0) {
      const found = rows.find((t) => t.number === wanted) ?? ((await supabase.from("tickets").select("*").eq("org_id", org.id).eq("number", wanted).maybeSingle()).data as Ticket | null);
      if (!found) missing = true;
      else {
        const [comments, activity, files] = await Promise.all([
          supabase.from("ticket_comments").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at"),
          supabase.from("ticket_activity").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at", { ascending: false }).limit(100),
          supabase.from("ticket_attachments").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at"),
        ]);
        if (comments.error || activity.error || files.error) throw new Error("That task could not be loaded.");
        const attachments = (files.data ?? []) as TicketAttachment[];
        const urls = await signMediaPaths(org.id, attachments.map((a) => a.path));
        detail = {
          ticket: toBoardTicket(found),
          comments: ((comments.data ?? []) as TicketComment[]).map((c) => ({ id: c.id, authorId: c.author_id, body: c.body, at: c.created_at })),
          activity: ((activity.data ?? []) as TicketActivity[]).map((a) => ({ id: a.id, actorId: a.actor_id, action: a.action, detail: a.detail as Record<string, unknown>, at: a.created_at })),
          attachments: attachments.map((a) => ({ id: a.id, name: a.name, href: a.link_url ?? (a.path ? urls[a.path] ?? null : null), isLink: Boolean(a.link_url), addedBy: a.uploaded_by })),
        };
      }
    }

    content = (
      <BoardView
        tickets={rows.map(toBoardTicket)}
        people={(peopleRes.data ?? []).map((p) => ({ userId: p.user_id, name: p.full_name, avatar: p.avatar_url, level: p.level }))}
        brands={ctx.brands.map((b) => ({ id: b.id, name: b.name }))}
        activeBrandId={brand?.id ?? null}
        meId={ctx.user.id}
        level={level === "full" ? "full" : level === "edit" ? "edit" : "view"}
        detail={detail}
        missing={missing}
        full={rows.length === LIMIT}
      />
    );
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader title="Team" serifWord="board" subtitle="Everything the team is working on. Finished work goes to the reviewer before it counts as done." />
      {content}
    </AppShell>
  );
}

const toBoardTicket = (t: Ticket) => ({
  id: t.id,
  number: t.number,
  title: t.title,
  description: t.description,
  type: t.type,
  priority: t.priority,
  status: t.status,
  position: t.position,
  brandId: t.brand_id,
  reporterId: t.reporter_id,
  assigneeId: t.assignee_id,
  reviewerId: t.reviewer_id,
  dueDate: t.due_date,
  rejectionNote: t.rejection_note,
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});
