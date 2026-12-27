import "server-only";
import { fileType, finalVersion, type TicketStatus, type WorkFile } from "@growth-os/shared";
import type { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";

type Context = Awaited<ReturnType<typeof getAppContext>>;

/** The newest files of each kind that the page holds at once. */
export const TASK_FILES_LIMIT = 1000;
export const POST_FILES_LIMIT = 300;

const chunks = <T>(list: T[], size = 200) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The workspace's files: those on tasks, and the pictures of posts for someone who may see Creative Review. */
export async function loadFiles({ supabase, org, features }: Context): Promise<{ files: WorkFile[]; full: boolean }> {
  const seesPosts = features.some((f) => f.feature === "review" && f.level !== "none");
  const fail = (what: string, message: string) => new Error(`The files could not be loaded (${what}): ${message}`);

  const [attached, media] = await Promise.all([
    supabase.from("ticket_attachments").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(TASK_FILES_LIMIT),
    seesPosts
      ? supabase.from("content_item_media").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(POST_FILES_LIMIT)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (attached.error) throw fail("task files", attached.error.message);
  if (media.error) throw fail("post files", media.error.message);
  const taskRows = attached.data ?? [];
  const postRows = media.data ?? [];

  const ticketIds = [...new Set(taskRows.map((a) => a.ticket_id))];
  const tickets = new Map<string, { number: number; title: string; status: TicketStatus; brandId: string | null; projectId: string | null }>();
  const versions = new Map<string, { id: string; number: number; decision: "accepted" | "sent_back" | null }[]>();
  for (const ids of chunks(ticketIds)) {
    const [t, v] = await Promise.all([
      supabase.from("tickets").select("id, number, title, status, brand_id, project_id").eq("org_id", org.id).in("id", ids),
      supabase.from("ticket_versions").select("id, ticket_id, number, decision").eq("org_id", org.id).in("ticket_id", ids),
    ]);
    if (t.error) throw fail("tasks", t.error.message);
    if (v.error) throw fail("versions", v.error.message);
    for (const x of t.data ?? []) tickets.set(x.id, { number: x.number, title: x.title, status: x.status, brandId: x.brand_id, projectId: x.project_id });
    for (const x of v.data ?? []) versions.set(x.ticket_id, [...(versions.get(x.ticket_id) ?? []), x]);
  }

  const posts = new Map<string, { title: string; brandId: string }>();
  for (const ids of chunks([...new Set(postRows.map((m) => m.content_item_id))])) {
    const res = await supabase.from("content_items").select("id, title, type, brand_id").eq("org_id", org.id).in("id", ids);
    if (res.error) throw fail("posts", res.error.message);
    for (const c of res.data ?? []) posts.set(c.id, { title: c.title || `Untitled ${c.type}`, brandId: c.brand_id });
  }

  const urls = await signMediaPaths(org.id, [...taskRows.map((a) => a.path), ...postRows.map((m) => m.path)]);

  const files: WorkFile[] = [];
  for (const a of taskRows) {
    const t = tickets.get(a.ticket_id);
    if (!t) continue;
    const of = versions.get(a.ticket_id) ?? [];
    const version = of.find((v) => v.id === a.version_id);
    const type = fileType(a.link_url ? null : a.content_type);
    const view = a.path ? urls[a.path] ?? null : null;
    files.push({
      id: a.id,
      source: a.link_url ? "link" : !version ? "attachment" : finalVersion(of, t.status)?.id === version.id ? "final" : "version",
      name: a.name,
      type,
      brandId: t.brandId,
      projectId: t.projectId,
      taskNumber: t.number,
      taskTitle: t.title,
      version: version?.number ?? null,
      at: a.created_at,
      sizeBytes: a.size_bytes,
      href: a.link_url ?? `/api/files/download?from=task&id=${a.id}`,
      preview: view,
    });
  }
  for (const m of postRows) {
    const post = posts.get(m.content_item_id);
    if (!post) continue;
    files.push({
      id: m.id,
      source: "creative",
      name: `${post.title}${m.position ? ` (${m.position + 1})` : ""}`,
      type: m.kind,
      brandId: post.brandId,
      projectId: null,
      taskNumber: null,
      taskTitle: post.title,
      version: null,
      at: m.created_at,
      sizeBytes: null,
      href: `/api/files/download?from=post&id=${m.id}`,
      preview: urls[m.path] ?? null,
    });
  }
  return { files, full: taskRows.length === TASK_FILES_LIMIT || postRows.length === POST_FILES_LIMIT };
}
