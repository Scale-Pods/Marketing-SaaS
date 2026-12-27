import "server-only";
import { AppError } from "@growth-os/shared";
import type { OrgContext } from "@/lib/api/with-org";
import { deleteFolder } from "@/lib/server-only/r2";

const TABLE = { video: "video_jobs", carousel: "carousel_jobs" } as const;

/**
 * Delete one carousel or video. The database allows only an owner or admin; a running one is left alone.
 * The files go with it unless the content library still points at them (a saved copy keeps working).
 */
export async function deleteStudioItem(
  ctx: OrgContext,
  item: { kind: keyof typeof TABLE; id: string; brandId: string; contentItemId: string | null },
): Promise<{ filesKept: boolean; filesFailed: boolean }> {
  if (ctx.role !== "owner" && ctx.role !== "admin") throw new AppError("FORBIDDEN", "Only an owner or admin can delete this.", 403);

  const { data, error } = await ctx.supabase.from(TABLE[item.kind]).delete().eq("id", item.id).eq("org_id", ctx.orgId).in("status", ["draft_ready", "done", "failed"]).select("id");
  if (error) {
    ctx.log.error("could not delete studio item", { kind: item.kind, id: item.id, error: error.message });
    throw new AppError("INTERNAL_ERROR", "Could not delete it. Please try again.", 500);
  }
  if (!data.length) throw new AppError("VALIDATION_ERROR", "This is still being worked on. Wait for it to finish, then delete it.", 400);

  const prefix = `org/${ctx.orgId}/brand/${item.brandId}/${item.kind}/${item.id}/`;
  if (item.contentItemId) return { filesKept: true, filesFailed: false };
  const used = await ctx.supabase.from("content_item_media").select("id").eq("org_id", ctx.orgId).like("path", `${prefix}%`).limit(1);
  // A post's earlier pictures are kept too.
  const earlier = await ctx.supabase.from("content_media_history").select("id").eq("org_id", ctx.orgId).like("path", `${prefix}%`).limit(1);
  // When in doubt, keep the files: a leftover file is harmless, a broken saved post is not.
  if (used.error || used.data.length || earlier.error || earlier.data.length) return { filesKept: true, filesFailed: false };
  try {
    await deleteFolder(prefix);
    return { filesKept: false, filesFailed: false };
  } catch (e) {
    ctx.log.error("deleted the record but could not remove its files", { kind: item.kind, id: item.id, error: e instanceof Error ? e.message : String(e) });
    return { filesKept: false, filesFailed: true };
  }
}
