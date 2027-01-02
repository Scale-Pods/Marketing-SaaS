import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrandMemory } from "@growth-os/ai";
import type { Logger } from "./runner";

/** What Growth OS remembers about a brand. Service role, and every query is filtered by org. */

export interface Lesson {
  orgId: string;
  brandId: string;
  lesson: string;
  /** change: asked of a finished post. idea: said about ideas. review: a reviewer's note. */
  source: "change" | "idea" | "review";
  userId: string | null;
}

export type Remember = (l: Lesson) => Promise<void>;

export const rememberIn =
  (db: SupabaseClient): Remember =>
  async (l) => {
    const { error } = await db.rpc("remember_lesson", { p_org: l.orgId, p_brand: l.brandId, p_lesson: l.lesson, p_source: l.source, p_user: l.userId });
    if (error) throw new Error(`remember: ${error.message}`);
  };

/** Remembering is on the side: the paid work is done and saved, so a failure here is written down and nothing else. */
export async function tryRemember(remember: Remember, l: Lesson, log: Logger): Promise<void> {
  if (!l.lesson) return;
  try {
    await remember(l);
  } catch (e) {
    log.warn("a preference was not remembered", { org_id: l.orgId, brand_id: l.brandId, error: e instanceof Error ? e.message : String(e) });
  }
}

const firstLine = (t: string | null | undefined) => (t ?? "").split("\n").find((l) => l.trim())?.trim().slice(0, 160) ?? "";
const unique = (items: string[], most: number) => [...new Set(items.filter(Boolean))].slice(0, most);
const LATELY_MS = 90 * 86_400_000;

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** What their own history says they like: posts they approved, why posts were sent back, what did well. */
export async function brandMemory(db: SupabaseClient, orgId: string, brandId: string): Promise<BrandMemory> {
  const since = new Date(Date.now() - LATELY_MS).toISOString();
  const [approved, sentBack, best, pictures] = await Promise.all([
    db.from("content_items").select("title, body").eq("org_id", orgId).eq("brand_id", brandId).in("status", ["approved", "scheduled", "published"]).is("version_of", null).order("updated_at", { ascending: false }).limit(5),
    db.from("content_activity").select("note, content_items!inner(brand_id)").eq("org_id", orgId).eq("content_items.brand_id", brandId).eq("kind", "sent_back").not("note", "is", null).gte("created_at", since).order("created_at", { ascending: false }).limit(6),
    db.from("post_analytics").select("scheduled_post_id").eq("org_id", orgId).eq("brand_id", brandId).gte("published_at", since).gt("engagement", 0).order("engagement", { ascending: false }).limit(3),
    db.from("jobs").select("input_ref").eq("org_id", orgId).eq("brand_id", brandId).eq("kind", "studio.generate").eq("status", "done").not("input_ref->change", "is", null).order("created_at", { ascending: false }).limit(6),
  ]);
  must(approved.error, "load approved posts");
  must(sentBack.error, "load sent back posts");
  must(best.error, "load best posts");
  must(pictures.error, "load picture changes");

  const ids = (best.data ?? []).map((b) => b.scheduled_post_id as string).filter(Boolean);
  let captions: string[] = [];
  if (ids.length > 0) {
    const posts = await db.from("scheduled_posts").select("caption").eq("org_id", orgId).in("id", ids);
    must(posts.error, "load best captions");
    captions = (posts.data ?? []).map((p) => firstLine(p.caption as string | null));
  }
  return {
    approved: unique((approved.data ?? []).map((a) => firstLine((a.title as string | null) || (a.body as string | null))), 5),
    sentBack: unique((sentBack.data ?? []).map((a) => firstLine(a.note as string | null)), 5),
    best: unique(captions, 3),
    pictureAsks: unique((pictures.data ?? []).map((j) => String((j.input_ref as { change?: { note?: unknown } } | null)?.change?.note ?? "").trim().slice(0, 160)), 5),
  };
}
