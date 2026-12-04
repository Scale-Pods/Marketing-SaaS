import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@growth-os/db";

const BATCH = 150;

/** What to call each post: the content's title, otherwise the first line of what was sent. */
export async function postLabels(
  supabase: SupabaseClient<Database>,
  orgId: string,
  postIds: string[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const ids = [...new Set(postIds)];
  for (let i = 0; i < ids.length; i += BATCH) {
    const { data: posts, error } = await supabase
      .from("scheduled_posts")
      .select("id, caption, content_item_id")
      .eq("org_id", orgId)
      .in("id", ids.slice(i, i + BATCH));
    if (error) throw new Error(`Could not load the posts: ${error.message}`);

    const contentIds = [...new Set((posts ?? []).flatMap((p) => (p.content_item_id ? [p.content_item_id] : [])))];
    const titles = new Map<string, string>();
    if (contentIds.length > 0) {
      const { data: items, error: itemErr } = await supabase.from("content_items").select("id, title").eq("org_id", orgId).in("id", contentIds);
      if (itemErr) throw new Error(`Could not load the post titles: ${itemErr.message}`);
      for (const c of items ?? []) if (c.title?.trim()) titles.set(c.id, c.title.trim());
    }
    for (const p of posts ?? []) {
      const label = (p.content_item_id && titles.get(p.content_item_id)) || p.caption.trim().split("\n")[0]?.slice(0, 120);
      if (label) labels.set(p.id, label);
    }
  }
  return labels;
}
