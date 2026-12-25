import "server-only";
import type { ContentItemMedia, ScheduledPost, SocialAccount } from "@growth-os/db";
import type { createClient } from "@/lib/supabase/server";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import type { PostFile, PostView } from "@/components/posts/types";

type Client = Awaited<ReturnType<typeof createClient>>;
type StoredFile = { asset_id?: unknown; path?: unknown; kind?: unknown };

const filesOf = (post: ScheduledPost) => (Array.isArray(post.media) ? post.media : []) as StoredFile[];
const fileKind = (kind: unknown): PostFile["kind"] => (kind === "pdf" ? "pdf" : kind === "video" || kind === "post-video" ? "video" : "image");

/** Posts as the screens show them, with short-lived links to their files. `orgId` comes from the session. */
export async function toPostViews(supabase: Client, orgId: string, rows: ScheduledPost[], accounts: SocialAccount[]): Promise<PostView[]> {
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  // A post holds either an upload's id (written in the composer) or a file path (copied from its content).
  const assetIds = [...new Set(rows.flatMap((p) => filesOf(p).map((f) => f.asset_id)).filter((x): x is string => typeof x === "string"))];
  const itemIds = [...new Set(rows.map((p) => p.content_item_id).filter((x): x is string => Boolean(x)))];
  const [assetRes, itemMediaRes] = await Promise.all([
    assetIds.length ? supabase.from("media_assets").select("id, path, kind").eq("org_id", orgId).in("id", assetIds) : Promise.resolve({ data: [] as { id: string; path: string; kind: string }[] }),
    itemIds.length ? supabase.from("content_item_media").select("path, thumb_path").eq("org_id", orgId).in("content_item_id", itemIds) : Promise.resolve({ data: [] as Pick<ContentItemMedia, "path" | "thumb_path">[] }),
  ]);
  const assets = new Map((assetRes.data ?? []).map((a) => [a.id, a]));
  const thumbs = new Map((itemMediaRes.data ?? []).map((m) => [m.path, m.thumb_path]));

  const stored = rows.map((post) =>
    filesOf(post).flatMap((f) => {
      const asset = typeof f.asset_id === "string" ? assets.get(f.asset_id) : undefined;
      const path = asset?.path ?? (typeof f.path === "string" ? f.path : null);
      return path ? [{ kind: fileKind(asset?.kind ?? f.kind), path, thumb: thumbs.get(path) ?? null }] : [];
    }),
  );
  const urls = await signMediaPaths(orgId, stored.flatMap((list) => list.flatMap((f) => [f.path, f.thumb])));

  return rows.map((p, i) => {
    const account = accountsById.get(p.social_account_id);
    return {
      id: p.id,
      status: p.status,
      caption: p.caption ?? "",
      scheduledFor: p.scheduled_for,
      publishedAt: p.published_at,
      createdAt: p.created_at,
      postUrl: p.post_url,
      error: p.last_error_message,
      contentItemId: p.content_item_id,
      story: (p.platform_options as { placement?: unknown } | null)?.placement === "story",
      platform: account?.platform ?? null,
      accountName: account?.display_name ?? null,
      files: stored[i]!.map((f) => ({ kind: f.kind, url: urls[f.path] ?? null, thumb: (f.thumb && urls[f.thumb]) || null })),
    };
  });
}
