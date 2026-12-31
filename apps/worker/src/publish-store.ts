import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { MAX_IMAGE_SIDE, aiFile } from "@growth-os/shared";
import { socialError, type MediaItem } from "@growth-os/social";
import type { HealthStore } from "./health-check";
import type { ObjectStore } from "./r2";
import type { AccountRecord, PostRecord, PublishStore } from "./publish";

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const mediaType = (kind: string): MediaItem["type"] => (kind === "pdf" ? "pdf" : kind === "post-video" ? "video" : "image");

const X_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The file to hand to one platform. Instagram publishes only JPEG and X takes pictures only up to 5 MB, so where the
 * stored picture does not fit, a JPEG copy is put next to it. The original is never changed.
 */
async function fileFor(objects: ObjectStore, platform: string, path: string, type: MediaItem["type"]): Promise<string> {
  const needsLook = type === "image" && (platform === "x" || (platform === "instagram" && !/\.jpe?g$/i.test(path)));
  if (!needsLook) return path;
  try {
    const original = await objects.get(path);
    if (platform === "x" && original.length <= X_IMAGE_MAX_BYTES) return path;
    const jpeg = await sharp(original, { failOn: "error" })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: MAX_IMAGE_SIDE, height: MAX_IMAGE_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();
    const copy = `${path}.publish.jpg`;
    await objects.put(copy, jpeg, "image/jpeg");
    return copy;
  } catch (e) {
    throw socialError("MEDIA_INVALID", "One of the pictures could not be prepared for this channel. Re-attach it and try again.", e instanceof Error ? e.message : String(e));
  }
}

/** Publishing storage using the service role. Every write is scoped to one post id and requires it to still be `publishing`. */
export function supabasePublishStore(db: SupabaseClient, objects: ObjectStore): PublishStore {
  return {
    async loadPost(postId) {
      const { data: post, error } = await db
        .from("scheduled_posts")
        .select("id, org_id, brand_id, social_account_id, content_item_id, caption, media, platform_options, status, attempts, provider_post_id")
        .eq("id", postId)
        .maybeSingle();
      must(error, "load post");
      if (!post) return null;
      const [{ data: account, error: aErr }, { data: org, error: oErr }] = await Promise.all([
        db
          .from("social_accounts")
          .select("id, org_id, provider, provider_account_id, platform, status")
          .eq("id", post.social_account_id)
          .eq("org_id", post.org_id)
          .maybeSingle(),
        db.from("organizations").select("status").eq("id", post.org_id).maybeSingle(),
      ]);
      must(aErr, "load account");
      must(oErr, "load organization");
      return { post: post as PostRecord, account: (account as AccountRecord | null) ?? null, orgActive: org?.status === "active" };
    },

    async mediaFor(post, platform = "") {
      // Two shapes: { asset_id } is a composer upload; { path, kind } is a file the database copied from
      // approved content. Anything else stops the post: it must never go out without its pictures.
      const entries = (post.media ?? []) as unknown[];
      if (entries.length === 0) return [];
      const unreadable = () => socialError("MEDIA_INVALID", "One of the files for this post could not be found. Re-attach it and try again.");
      const refs = entries.map((entry): { assetId: string } | { path: string; type: MediaItem["type"] } => {
        const e = (typeof entry === "string" ? { asset_id: entry } : (entry ?? {})) as { asset_id?: unknown; path?: unknown; kind?: unknown };
        if (typeof e.asset_id === "string") return { assetId: e.asset_id };
        const own = typeof e.path === "string" && e.path.startsWith(`org/${post.org_id}/`) && !e.path.includes("..");
        if (!post.content_item_id || !own) throw unreadable();
        return { path: e.path as string, type: e.kind === "pdf" ? "pdf" : e.kind === "video" ? "video" : "image" };
      });

      const ids = refs.flatMap((r) => ("assetId" in r ? [r.assetId] : []));
      const byId = new Map<string, { path: string; kind: string }>();
      if (ids.length > 0) {
        const { data, error } = await db.from("media_assets").select("id, path, kind").in("id", ids).eq("org_id", post.org_id);
        must(error, "load media");
        for (const a of data ?? []) byId.set(a.id as string, { path: a.path as string, kind: a.kind as string });
      }

      // Files from our studios say themselves whether AI made them; of videos, those made of AI clips.
      const files = new Map(refs.flatMap((r) => ("path" in r ? [[r.path, aiFile(r.path)] as const] : [])));
      const videos = [...files.values()].flatMap((f) => (!f.ai && f.video ? [f.video] : []));
      const clips = new Set<string>();
      if (videos.length > 0) {
        const { data, error } = await db.from("video_jobs").select("id").in("id", videos).eq("org_id", post.org_id).eq("mode", "clips");
        must(error, "load video");
        for (const v of data ?? []) clips.add(v.id as string);
      }
      const madeByAi = (path: string) => { const f = files.get(path)!; return f.ai || clips.has(f.video ?? ""); };

      const items: MediaItem[] = [];
      for (const r of refs) {
        if ("assetId" in r) {
          const a = byId.get(r.assetId);
          if (!a) throw unreadable();
          const type = mediaType(a.kind);
          items.push({ url: await objects.signedGet(await fileFor(objects, platform, a.path, type), 3600), type });
        } else {
          items.push({ url: await objects.signedGet(await fileFor(objects, platform, r.path, r.type), 3600), type: r.type, ...(madeByAi(r.path) ? { ai: true } : {}) });
        }
      }
      return items;
    },

    async recordAttempt(a) {
      const { error } = await db.from("publish_attempts").upsert(
        {
          org_id: a.orgId,
          post_id: a.postId,
          attempt_no: a.attemptNo,
          outcome: a.outcome,
          error_code: a.errorCode ?? null,
          error_message: a.errorMessage?.slice(0, 1000) ?? null,
          finished_at: new Date().toISOString(),
        },
        { onConflict: "post_id,attempt_no" },
      );
      must(error, "record attempt");
    },

    async setProviderPostId(postId, providerPostId, url) {
      const { error } = await db.from("scheduled_posts").update({ provider_post_id: providerPostId, post_url: url }).eq("id", postId);
      must(error, "store provider post id");
    },

    async markPublished(postId) {
      const now = new Date().toISOString();
      const { error } = await db
        .from("scheduled_posts")
        .update({ status: "published", published_at: now, locked_at: null, last_error_code: null, last_error_message: null })
        .eq("id", postId)
        .eq("status", "publishing");
      must(error, "mark published");
    },

    async reschedule(postId, at, code, message) {
      const { error } = await db
        .from("scheduled_posts")
        .update({ status: "scheduled", scheduled_for: at.toISOString(), locked_at: null, last_error_code: code, last_error_message: message.slice(0, 1000) })
        .eq("id", postId)
        .eq("status", "publishing");
      must(error, "reschedule");
    },

    async markFailed(postId, code, message) {
      const { error } = await db
        .from("scheduled_posts")
        .update({ status: "failed", locked_at: null, last_error_code: code, last_error_message: message.slice(0, 1000) })
        .eq("id", postId)
        .eq("status", "publishing");
      must(error, "mark failed");
    },

    async setAccountStatus(accountId, status) {
      const { error } = await db.from("social_accounts").update({ status }).eq("id", accountId);
      must(error, "set account status");
    },
  };
}

export function supabaseHealthStore(db: SupabaseClient): HealthStore {
  return {
    async listActive(limit) {
      const { data, error } = await db
        .from("social_accounts")
        .select("id, org_id, provider, provider_account_id, platform")
        .eq("status", "active")
        .order("last_checked_at", { ascending: true, nullsFirst: true })
        .limit(limit);
      must(error, "list accounts");
      return data ?? [];
    },
    async markChecked(accountId, newStatus) {
      const patch: Record<string, unknown> = { last_checked_at: new Date().toISOString() };
      if (newStatus) patch.status = newStatus;
      const { error } = await db.from("social_accounts").update(patch).eq("id", accountId);
      must(error, "mark checked");
    },
  };
}
