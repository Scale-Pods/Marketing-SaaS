import "server-only";
import type { BoardTicket } from "@growth-os/shared";
import type { Project, Ticket, TicketActivity, TicketAttachment, TicketComment, TicketTime } from "@growth-os/db";
import type { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { loadTeamGroups } from "@/lib/server-only/team";
import type { TicketDetail } from "@/components/board/types";

type Context = Awaited<ReturnType<typeof getAppContext>>;

export const BOARD_LIMIT = 1000;

export const toBoardTicket = (t: Ticket): BoardTicket => ({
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
  startDate: t.start_date,
  dueDate: t.due_date,
  acceptedAt: t.accepted_at,
  rejectionNote: t.rejection_note,
  projectId: t.project_id,
  format: t.format,
  size: t.size,
  source: t.source,
  parentId: t.parent_id,
  estimateMinutes: t.estimate_minutes,
  loggedMinutes: t.logged_minutes,
  progress: t.progress,
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});

/** The workspace's projects, newest first. A failed read is an error, never an empty list. */
export async function loadProjects(ctx: Context): Promise<Project[]> {
  const { data, error } = await ctx.supabase.from("projects").select("*").eq("org_id", ctx.org.id).order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(`Could not load the projects: ${error.message}`);
  return (data ?? []) as Project[];
}

/**
 * What a board shows: the brand's tasks (or one project's), the people, teams and projects to choose from, and the
 * task named in the address with its comments, files and history.
 */
export async function loadBoard(ctx: Context, options: { projectId?: string; wanted?: number }) {
  const { supabase, org, brand } = ctx;
  let query = supabase.from("tickets").select("*").eq("org_id", org.id);
  // A project's board is the whole project. Otherwise: the chosen brand's tasks and those of no brand.
  if (options.projectId) query = query.eq("project_id", options.projectId);
  else if (brand) query = query.or(`brand_id.eq.${brand.id},brand_id.is.null`);
  const [ticketsRes, peopleRes, teams, projects] = await Promise.all([
    query.order("updated_at", { ascending: false }).limit(BOARD_LIMIT),
    supabase.rpc("board_people", { p_org: org.id }),
    loadTeamGroups(ctx),
    loadProjects(ctx),
  ]);
  // An empty board would read as "there is no work".
  if (ticketsRes.error || peopleRes.error) throw new Error("The board could not be loaded.");
  const rows = (ticketsRes.data ?? []) as Ticket[];

  let detail: TicketDetail | null = null;
  let missing = false;
  const wanted = options.wanted ?? 0;
  if (Number.isInteger(wanted) && wanted > 0) {
    const found = rows.find((t) => t.number === wanted) ?? ((await supabase.from("tickets").select("*").eq("org_id", org.id).eq("number", wanted).maybeSingle()).data as Ticket | null);
    if (!found) missing = true;
    else {
      // Asked for by themselves: the list may hold another brand's tasks, or only the newest ones.
      const [comments, activity, files, time, parts, parent] = await Promise.all([
        supabase.from("ticket_comments").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at"),
        supabase.from("ticket_activity").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at", { ascending: false }).limit(100),
        supabase.from("ticket_attachments").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at"),
        supabase.from("ticket_time").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("day", { ascending: false }).order("created_at", { ascending: false }).limit(500),
        supabase.from("tickets").select("*").eq("org_id", org.id).eq("parent_id", found.id).order("number"),
        found.parent_id ? supabase.from("tickets").select("number, title").eq("org_id", org.id).eq("id", found.parent_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      ]);
      if (comments.error || activity.error || files.error || time.error || parts.error || parent.error) throw new Error("That task could not be loaded.");
      const attachments = (files.data ?? []) as TicketAttachment[];
      const urls = await signMediaPaths(org.id, attachments.map((a) => a.path));
      detail = {
        ticket: toBoardTicket(found),
        parent: parent.data ? { number: parent.data.number, title: parent.data.title } : null,
        subtasks: ((parts.data ?? []) as Ticket[]).map(toBoardTicket),
        time: ((time.data ?? []) as TicketTime[]).map((e) => ({ id: e.id, userId: e.user_id, minutes: e.minutes, day: e.day, note: e.note })),
        comments: ((comments.data ?? []) as TicketComment[]).map((c) => ({ id: c.id, authorId: c.author_id, body: c.body, at: c.created_at })),
        activity: ((activity.data ?? []) as TicketActivity[]).map((a) => ({ id: a.id, actorId: a.actor_id, action: a.action, detail: a.detail as Record<string, unknown>, at: a.created_at })),
        attachments: attachments.map((a) => ({ id: a.id, name: a.name, href: a.link_url ?? (a.path ? urls[a.path] ?? null : null), isLink: Boolean(a.link_url), addedBy: a.uploaded_by })),
      };
    }
  }

  return {
    tickets: rows.map(toBoardTicket),
    people: (peopleRes.data ?? []).map((p) => ({ userId: p.user_id, name: p.full_name, avatar: p.avatar_url, level: p.level })),
    teams: teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.memberIds })),
    projects,
    detail,
    missing,
    full: rows.length === BOARD_LIMIT,
  };
}
