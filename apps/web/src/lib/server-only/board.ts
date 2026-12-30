import "server-only";
import { fileType, type BoardTicket } from "@growth-os/shared";
import type { Project, Ticket, TicketActivity, TicketAttachment, TicketComment, TicketTime, TicketVersionRow } from "@growth-os/db";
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
  deliveredAt: t.delivered_at,
  contentItemId: t.content_item_id,
  rejectionNote: t.rejection_note,
  projectId: t.project_id,
  format: t.format,
  size: t.size,
  source: t.source,
  clientState: t.client_state,
  fromClient: t.client_brief_by !== null,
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
      const [comments, activity, files, time, parts, parent, versions, posts] = await Promise.all([
        supabase.from("ticket_comments").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at"),
        supabase.from("ticket_activity").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at", { ascending: false }).limit(100),
        supabase.from("ticket_attachments").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("created_at"),
        supabase.from("ticket_time").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("day", { ascending: false }).order("created_at", { ascending: false }).limit(500),
        supabase.from("tickets").select("*").eq("org_id", org.id).eq("parent_id", found.id).order("number"),
        found.parent_id ? supabase.from("tickets").select("number, title").eq("org_id", org.id).eq("id", found.parent_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
        supabase.from("ticket_versions").select("*").eq("org_id", org.id).eq("ticket_id", found.id).order("number", { ascending: false }),
        // The posts a task can be linked to: the newest of its brand (or of any, for a task of no brand).
        (() => {
          const q = supabase.from("content_items").select("id, title, type, status").eq("org_id", org.id).neq("status", "archived");
          return (found.brand_id ? q.eq("brand_id", found.brand_id) : q).order("created_at", { ascending: false }).limit(100);
        })(),
      ]);
      if (comments.error || activity.error || files.error || time.error || parts.error || parent.error || versions.error || posts.error) throw new Error("That task could not be loaded.");
      const named = (c: { title: string | null; type: string }) => c.title || `Untitled ${c.type}`;
      let post = (posts.data ?? []).find((c) => c.id === found.content_item_id) ?? null;
      if (found.content_item_id && !post) {
        const older = await supabase.from("content_items").select("id, title, type, status").eq("org_id", org.id).eq("id", found.content_item_id).maybeSingle();
        if (older.error) throw new Error("That task could not be loaded.");
        post = older.data;
      }
      // Client View: is this task's project shown to anyone, and who.
      const [shares, clients] = await Promise.all([
        found.project_id ? supabase.from("client_projects").select("client_id").eq("org_id", org.id).eq("project_id", found.project_id) : Promise.resolve({ data: [] as { client_id: string }[], error: null }),
        supabase.from("client_people").select("id, name, removed_at").eq("org_id", org.id),
      ]);
      if (shares.error || clients.error) throw new Error("That task could not be loaded.");
      const clientNames = new Map((clients.data ?? []).map((c) => [c.id, c.name]));
      const versionRows = (versions.data ?? []) as TicketVersionRow[];
      const sent = versionRows.find((v) => v.id === found.client_version_id) ?? null;
      const attachments = (files.data ?? []) as TicketAttachment[];
      const urls = await signMediaPaths(org.id, attachments.map((a) => a.path));
      const stored = (a: TicketAttachment) => ({ id: a.id, name: a.name, type: fileType(a.content_type), view: a.path ? urls[a.path] ?? null : null, download: `/api/files/download?from=task&id=${a.id}` });
      detail = {
        ticket: toBoardTicket(found),
        parent: parent.data ? { number: parent.data.number, title: parent.data.title } : null,
        subtasks: ((parts.data ?? []) as Ticket[]).map(toBoardTicket),
        time: ((time.data ?? []) as TicketTime[]).map((e) => ({ id: e.id, userId: e.user_id, minutes: e.minutes, day: e.day, note: e.note })),
        comments: ((comments.data ?? []) as TicketComment[]).map((c) => ({ id: c.id, authorId: c.author_id, body: c.body, at: c.created_at, versionId: c.version_id, clientVisible: c.client_visible, clientName: c.client_id ? (clientNames.get(c.client_id) ?? "Client") : null })),
        client: {
          // a subtask is never shown to a client
          shared: !found.parent_id && (shares.data ?? []).length > 0,
          names: (shares.data ?? []).map((s) => clientNames.get(s.client_id) ?? "Client"),
          hidden: found.client_hidden,
          state: found.client_state,
          sentNumber: sent?.number ?? null,
          latestSent: versionRows.length > 0 && found.client_version_id === versionRows[0]!.id,
          note: sent?.client_note ?? null,
          briefBy: found.client_brief_by ? (clientNames.get(found.client_brief_by) ?? "A client") : null,
        },
        versions: ((versions.data ?? []) as TicketVersionRow[]).map((v) => ({
          id: v.id, number: v.number, note: v.note, createdBy: v.created_by, createdAt: v.created_at,
          decision: v.decision, decisionNote: v.decision_note, decidedBy: v.decided_by, decidedAt: v.decided_at,
          files: attachments.filter((a) => a.version_id === v.id).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(stored),
        })),
        post: post ? { id: post.id, title: named(post), status: post.status } : null,
        posts: (posts.data ?? []).map((c) => ({ id: c.id, title: named(c) })),
        activity: ((activity.data ?? []) as TicketActivity[]).map((a) => ({ id: a.id, actorId: a.actor_id, action: a.action, detail: a.detail as Record<string, unknown>, at: a.created_at })),
        attachments: attachments.filter((a) => !a.version_id).map((a) => ({ id: a.id, name: a.name, href: a.link_url ?? (a.path ? urls[a.path] ?? null : null), isLink: Boolean(a.link_url), addedBy: a.uploaded_by })),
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
