import { createHmac } from "node:crypto";
import { socialError } from "../errors";
import type { FetchLike, PlatformAdapter } from "./types";

/**
 * Meta Graph API version verified from:
 * https://developers.facebook.com/docs/graph-api/changelog (v27.0 released Nov 4, 2026)
 */
export const DEFAULT_META_GRAPH_VERSION = "v27.0";

const FACEBOOK_REQUIRED_PERMISSIONS = [
  "pages_show_list",
  "pages_manage_posts",
  "pages_read_engagement",
] as const;

export interface MetaConfig {
  appId: string;
  appSecret: string;
  configId: string;
  graphVersion: string;
  fetch: FetchLike;
}

export interface MetaPageCandidate {
  id: string;
  name: string;
  category: string | null;
  accessToken: string;
}

export interface MetaInstagramCandidate {
  id: string;
  username: string | null;
}

export function computeAppSecretProof(accessToken: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(accessToken).digest("hex");
}

/** Meta's answer to a refused request, safe to log: no addresses, no app secret, nothing long enough to be a token. */
function refusal(res: { status: number; data: { error?: { code?: number; error_subcode?: number; type?: string; message?: string } } }, appSecret: string): string {
  const e = res.data.error ?? {};
  const message = String(e.message ?? "no message")
    .replace(/https?:\/\/\S+/g, "[link]")
    .split(appSecret)
    .join("[secret]")
    .replace(/[A-Za-z0-9_|-]{16,}/g, "[hidden]")
    .slice(0, 200);
  return `HTTP ${res.status}, code ${e.code ?? "-"}, subcode ${e.error_subcode ?? "-"}, ${e.type ?? "-"}: ${message}`;
}

/**
 * Shared Meta Graph fetch helper.
 * Never logs or throws URLs, query strings, tokens, codes, or secrets.
 */
async function metaGraphJson<T>(
  fetchFn: FetchLike,
  url: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T & { error?: { code?: number; error_subcode?: number; type?: string; message?: string } } }> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch {
    throw socialError("PROVIDER_DOWN", "Could not reach Meta right now. Please try again.");
  }

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { code?: number; error_subcode?: number; type?: string };
  };
  return { ok: res.ok, status: res.status, data };
}

/**
 * Verify a Meta token via /debug_token and (for Instagram) /{account_id}?fields=id.
 * Throws AUTH_EXPIRED ONLY on documented invalid-token responses:
 * - /debug_token: data.is_valid === false (https://developers.facebook.com/docs/graph-api/reference/v27.0/debug_token)
 * - OAuth code 190 (https://developers.facebook.com/docs/graph-api/guides/error-handling)
 * - OAuth code 100 with error_subcode 33 on /{account_id} (https://developers.facebook.com/docs/graph-api/guides/error-handling)
 * Never throws AUTH_EXPIRED on network failures, 5xx, timeouts, or 429 rate limits.
 */
export async function checkMetaTokenHealth(p: {
  fetch: FetchLike;
  graphVersion: string;
  appId: string;
  appSecret: string;
  platform: "facebook" | "instagram";
  accessToken: string;
  providerAccountId: string;
}): Promise<{ ok: true } | { ok: false; transient: boolean }> {
  const appAccessToken = `${p.appId}|${p.appSecret}`;
  const debugUrl = new URL(`https://graph.facebook.com/${p.graphVersion}/debug_token`);
  debugUrl.searchParams.set("input_token", p.accessToken);
  debugUrl.searchParams.set("access_token", appAccessToken);
  debugUrl.searchParams.set("appsecret_proof", computeAppSecretProof(appAccessToken, p.appSecret));

  let debugRes: Awaited<ReturnType<typeof metaGraphJson<{ data?: { is_valid?: boolean } }>>>;
  try {
    debugRes = await metaGraphJson<{ data?: { is_valid?: boolean } }>(p.fetch, debugUrl.toString());
  } catch {
    return { ok: false, transient: true };
  }

  if (debugRes.status >= 500 || debugRes.status === 429) return { ok: false, transient: true };
  if (!debugRes.ok) {
    if (debugRes.data.error?.code === 190) return { ok: false, transient: false };
    return { ok: false, transient: true };
  }
  if (debugRes.data.data?.is_valid === false) return { ok: false, transient: false };
  if (debugRes.data.data?.is_valid !== true) return { ok: false, transient: true };

  if (p.platform === "instagram") {
    const acctUrl = new URL(`https://graph.facebook.com/${p.graphVersion}/${p.providerAccountId}`);
    acctUrl.searchParams.set("fields", "id");
    acctUrl.searchParams.set("access_token", p.accessToken);
    acctUrl.searchParams.set("appsecret_proof", computeAppSecretProof(p.accessToken, p.appSecret));

    let acctRes: Awaited<ReturnType<typeof metaGraphJson<{ id?: string }>>>;
    try {
      acctRes = await metaGraphJson<{ id?: string }>(p.fetch, acctUrl.toString());
    } catch {
      return { ok: false, transient: true };
    }

    if (acctRes.status >= 500 || acctRes.status === 429) return { ok: false, transient: true };
    if (!acctRes.ok) {
      const code = acctRes.data.error?.code;
      const subcode = acctRes.data.error?.error_subcode;
      if (code === 190 || (code === 100 && subcode === 33)) {
        return { ok: false, transient: false };
      }
      return { ok: false, transient: true };
    }
  }

  return { ok: true };
}

export async function listMetaPages(p: {
  fetch: FetchLike;
  graphVersion: string;
  appSecret: string;
  userToken: string;
}): Promise<{ pages: MetaPageCandidate[]; reason?: "no_pages" | "no_content_task" }> {
  const proof = computeAppSecretProof(p.userToken, p.appSecret);
  const firstUrl = new URL(`https://graph.facebook.com/${p.graphVersion}/me/accounts`);
  firstUrl.searchParams.set("fields", "id,name,category,access_token,tasks");
  firstUrl.searchParams.set("limit", "100");
  firstUrl.searchParams.set("access_token", p.userToken);
  firstUrl.searchParams.set("appsecret_proof", proof);

  const raw: Array<{
    id?: string;
    name?: string;
    category?: string;
    access_token?: string;
    tasks?: string[];
  }> = [];

  let nextUrl: string | undefined = firstUrl.toString();
  for (let i = 0; i < 20 && nextUrl; i++) {
    const res: Awaited<
      ReturnType<
        typeof metaGraphJson<{
          data?: typeof raw;
          paging?: { next?: string };
        }>
      >
    > = await metaGraphJson(p.fetch, nextUrl);
    if (!res.ok) {
      if (res.data.error?.code === 190) throw socialError("AUTH_EXPIRED");
      throw socialError("PROVIDER_DOWN", "Could not load your Facebook Pages.");
    }
    if (Array.isArray(res.data.data)) raw.push(...res.data.data);
    nextUrl = safeNextUrl(res.data.paging?.next);
  }

  if (raw.length === 0) return { pages: [], reason: "no_pages" };

  const creatable: MetaPageCandidate[] = [];
  for (const item of raw) {
    if (
      typeof item.id === "string" &&
      item.id &&
      typeof item.name === "string" &&
      typeof item.access_token === "string" &&
      item.access_token &&
      Array.isArray(item.tasks) &&
      item.tasks.includes("CREATE_CONTENT")
    ) {
      creatable.push({
        id: item.id,
        name: item.name,
        category: typeof item.category === "string" ? item.category : null,
        accessToken: item.access_token,
      });
    }
  }

  if (creatable.length === 0) return { pages: [], reason: "no_content_task" };
  return { pages: creatable };
}

export async function listMetaInstagramAccounts(p: {
  fetch: FetchLike;
  graphVersion: string;
  appSecret: string;
  systemUserToken: string;
}): Promise<{ accounts: MetaInstagramCandidate[]; reason?: "no_accounts" }> {
  const proof = computeAppSecretProof(p.systemUserToken, p.appSecret);
  const firstUrl = new URL(`https://graph.facebook.com/${p.graphVersion}/me/assigned_instagram_accounts`);
  firstUrl.searchParams.set("fields", "id,username,permitted_roles");
  firstUrl.searchParams.set("limit", "100");
  firstUrl.searchParams.set("access_token", p.systemUserToken);
  firstUrl.searchParams.set("appsecret_proof", proof);

  const raw: Array<{ id?: string; username?: string }> = [];
  let nextUrl: string | undefined = firstUrl.toString();
  for (let i = 0; i < 20 && nextUrl; i++) {
    const res: Awaited<
      ReturnType<
        typeof metaGraphJson<{
          data?: typeof raw;
          paging?: { next?: string };
        }>
      >
    > = await metaGraphJson(p.fetch, nextUrl);
    if (!res.ok) {
      if (res.data.error?.code === 190) throw socialError("AUTH_EXPIRED");
      throw socialError("PROVIDER_DOWN", "Could not load your Instagram accounts.");
    }
    if (Array.isArray(res.data.data)) raw.push(...res.data.data);
    nextUrl = safeNextUrl(res.data.paging?.next);
  }

  if (raw.length === 0) return { accounts: [], reason: "no_accounts" };

  const out: MetaInstagramCandidate[] = [];
  for (const item of raw) {
    if (typeof item.id !== "string" || !item.id) continue;
    let username = typeof item.username === "string" && item.username ? item.username : null;
    if (!username) {
      const nodeUrl = new URL(`https://graph.facebook.com/${p.graphVersion}/${item.id}`);
      nodeUrl.searchParams.set("fields", "id,username");
      nodeUrl.searchParams.set("access_token", p.systemUserToken);
      nodeUrl.searchParams.set("appsecret_proof", proof);
      const nodeRes = await metaGraphJson<{ username?: string }>(p.fetch, nodeUrl.toString()).catch(() => null);
      if (nodeRes?.ok && typeof nodeRes.data.username === "string" && nodeRes.data.username) {
        username = nodeRes.data.username;
      }
    }
    out.push({ id: item.id, username });
  }

  if (out.length === 0) return { accounts: [], reason: "no_accounts" };
  return { accounts: out };
}

const GRAPH_ORIGIN = "https://graph.facebook.com/";

/** The next page of a list, only if it really is on Meta's Graph host (the link comes from a response, so it is checked, not trusted). */
function safeNextUrl(next: unknown): string | undefined {
  return typeof next === "string" && next.startsWith(GRAPH_ORIGIN) ? next : undefined;
}

function buildMetaLoginUrl(cfg: MetaConfig, state: string, redirectUri: string): string {
  // https://developers.facebook.com/docs/facebook-login/facebook-login-for-business
  const u = new URL(`https://www.facebook.com/${cfg.graphVersion}/dialog/oauth`);
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("config_id", cfg.configId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("override_default_response_type", "true");
  return u.toString();
}

export function facebookAdapter(cfg: MetaConfig): PlatformAdapter {
  return {
    platform: "facebook",

    connectUrl({ state, redirectUri }) {
      return buildMetaLoginUrl(cfg, state, redirectUri);
    },

    async connect({ code, redirectUri }) {
      const endpoint = `https://graph.facebook.com/${cfg.graphVersion}/oauth/access_token`;
      const shortRes = await metaGraphJson<{ access_token?: string }>(cfg.fetch, endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.appId,
          client_secret: cfg.appSecret,
          redirect_uri: redirectUri,
          code,
        }),
      });
      if (!shortRes.ok || !shortRes.data.access_token) {
        throw socialError("PLATFORM_REJECTED", "Facebook did not accept the connection.", refusal(shortRes, cfg.appSecret));
      }

      // Exchange for long-lived user token before /me/accounts so Page tokens do not expire on a timer:
      // https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
      // https://developers.facebook.com/docs/pages-api/get-started
      const longRes = await metaGraphJson<{ access_token?: string }>(cfg.fetch, endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: cfg.appId,
          client_secret: cfg.appSecret,
          fb_exchange_token: shortRes.data.access_token,
        }),
      });
      // A short-lived login would stop working within hours and leave the channel looking connected, so do not fall back to it.
      if (!longRes.ok || !longRes.data.access_token) {
        throw socialError("PLATFORM_REJECTED", "Facebook did not accept the connection. Please try again.", refusal(longRes, cfg.appSecret));
      }
      const userToken = longRes.data.access_token;

      const permUrl = new URL(`https://graph.facebook.com/${cfg.graphVersion}/me/permissions`);
      permUrl.searchParams.set("access_token", userToken);
      permUrl.searchParams.set("appsecret_proof", computeAppSecretProof(userToken, cfg.appSecret));
      const permRes = await metaGraphJson<{ data?: Array<{ permission?: string; status?: string }> }>(
        cfg.fetch,
        permUrl.toString(),
      );
      if (permRes.ok) {
        const granted = new Set(
          (permRes.data.data ?? [])
            .filter((x) => x.status === "granted" && typeof x.permission === "string")
            .map((x) => x.permission as string),
        );
        for (const reqPerm of FACEBOOK_REQUIRED_PERMISSIONS) {
          if (!granted.has(reqPerm)) {
            throw socialError("PLATFORM_REJECTED", "Please approve all requested Facebook Page permissions.");
          }
        }
      }

      return {
        account: {
          providerAccountId: "__pending__",
          platform: "facebook",
          displayName: "Pending Page selection",
          avatarUrl: null,
        },
        tokens: {
          accessToken: userToken,
          refreshToken: null,
          expiresAt: null,
          scopes: [...FACEBOOK_REQUIRED_PERMISSIONS],
        },
      };
    },

    async publish({ accessToken, providerAccountId, req }) {
      const images = req.media.filter((m) => m.type === "image");
      const videos = req.media.filter((m) => m.type === "video");
      const other = req.media.filter((m) => m.type !== "image" && m.type !== "video");
      if (other.length > 0 || videos.length > 1 || (videos.length > 0 && images.length > 0)) {
        throw socialError("MEDIA_INVALID", "Facebook Pages support text, images, or a single video per post.");
      }

      const base = `https://graph.facebook.com/${cfg.graphVersion}/${providerAccountId}`;

      if (videos.length === 1) {
        const res = await metaGraphJson<{ id?: string }>(cfg.fetch, `${base}/videos`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            file_url: videos[0]!.url,
            description: req.caption,
            access_token: accessToken,
          }),
        });
        if (!res.ok || !res.data.id) {
          throw socialError("PLATFORM_REJECTED", "Facebook did not accept the video post.");
        }
        return { providerPostId: res.data.id, url: `https://www.facebook.com/${res.data.id}` };
      }

      if (images.length === 1) {
        const res = await metaGraphJson<{ id?: string; post_id?: string }>(cfg.fetch, `${base}/photos`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            url: images[0]!.url,
            caption: req.caption,
            access_token: accessToken,
          }),
        });
        const id = res.data.post_id ?? res.data.id;
        if (!res.ok || !id) {
          throw socialError("PLATFORM_REJECTED", "Facebook did not accept the photo post.");
        }
        return { providerPostId: id, url: `https://www.facebook.com/${id}` };
      }

      const params = new URLSearchParams({ message: req.caption, access_token: accessToken });
      if (images.length > 1) {
        const attached: Array<{ media_fbid: string }> = [];
        for (const img of images) {
          const up = await metaGraphJson<{ id?: string }>(cfg.fetch, `${base}/photos`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ url: img.url, published: "false", access_token: accessToken }),
          });
          if (!up.ok || !up.data.id) {
            throw socialError("PLATFORM_REJECTED", "Facebook did not accept one of the images.");
          }
          attached.push({ media_fbid: up.data.id });
        }
        params.set("attached_media", JSON.stringify(attached));
      }

      const feedRes = await metaGraphJson<{ id?: string }>(cfg.fetch, `${base}/feed`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      });
      if (!feedRes.ok || !feedRes.data.id) {
        throw socialError("PLATFORM_REJECTED", "Facebook did not accept the post.");
      }
      return { providerPostId: feedRes.data.id, url: `https://www.facebook.com/${feedRes.data.id}` };
    },

    async check({ accessToken, providerAccountId }) {
      const result = await checkMetaTokenHealth({
        fetch: cfg.fetch,
        graphVersion: cfg.graphVersion,
        appId: cfg.appId,
        appSecret: cfg.appSecret,
        platform: "facebook",
        accessToken,
        providerAccountId,
      });
      if (!result.ok && !result.transient) throw socialError("AUTH_EXPIRED");
      if (!result.ok && result.transient) throw socialError("PROVIDER_DOWN");
      return "active";
    },
  };
}

export function instagramAdapter(cfg: MetaConfig): PlatformAdapter {
  return {
    platform: "instagram",

    connectUrl({ state, redirectUri }) {
      // https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide
      return buildMetaLoginUrl(cfg, state, redirectUri);
    },

    async connect({ code, redirectUri }) {
      const endpoint = `https://graph.facebook.com/${cfg.graphVersion}/oauth/access_token`;
      const res = await metaGraphJson<{ access_token?: string }>(cfg.fetch, endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.appId,
          client_secret: cfg.appSecret,
          redirect_uri: redirectUri,
          code,
        }),
      });
      if (!res.ok || !res.data.access_token) {
        throw socialError("PLATFORM_REJECTED", "Instagram did not accept the connection.", refusal(res, cfg.appSecret));
      }

      // System-user token (Expiration: Never): expiresAt = null
      return {
        account: {
          providerAccountId: "__pending__",
          platform: "instagram",
          displayName: "Pending account selection",
          avatarUrl: null,
        },
        tokens: {
          accessToken: res.data.access_token,
          refreshToken: null,
          expiresAt: null,
          scopes: [],
        },
      };
    },

    async publish({ accessToken, providerAccountId, req }) {
      if (req.media.length === 0) {
        throw socialError("MEDIA_INVALID", "Instagram requires at least one image or video.");
      }
      if (req.media.some((m) => m.type !== "image" && m.type !== "video")) {
        throw socialError("MEDIA_INVALID", "Instagram supports images and videos only.");
      }
      if (req.media.length > 10) {
        throw socialError("MEDIA_INVALID", "Instagram carousels support up to 10 items.");
      }

      const base = `https://graph.facebook.com/${cfg.graphVersion}/${providerAccountId}`;

      const waitForContainer = async (containerId: string) => {
        for (let i = 0; i < 15; i++) {
          const statusRes = await metaGraphJson<{ status_code?: string }>(
            cfg.fetch,
            `https://graph.facebook.com/${cfg.graphVersion}/${containerId}?fields=status_code&access_token=${encodeURIComponent(accessToken)}`,
          );
          const code = statusRes.data.status_code;
          if (code === "FINISHED") return;
          if (code === "ERROR" || code === "EXPIRED") {
            throw socialError("MEDIA_INVALID", "Instagram could not process the media.");
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        throw socialError("PROVIDER_DOWN", "Instagram media processing timed out.");
      };

      const createContainer = async (fields: Record<string, string>) => {
        const res = await metaGraphJson<{ id?: string }>(cfg.fetch, `${base}/media`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ ...fields, access_token: accessToken }),
        });
        if (!res.ok || !res.data.id) {
          throw socialError("PLATFORM_REJECTED", "Instagram did not accept the media.");
        }
        return res.data.id;
      };

      let creationId: string;
      const placement = typeof req.options.placement === "string" ? req.options.placement : undefined;

      if (req.media.length === 1) {
        const item = req.media[0]!;
        const fields: Record<string, string> =
          item.type === "video"
            ? { video_url: item.url, media_type: placement === "story" ? "STORIES" : "REELS", caption: req.caption }
            : { image_url: item.url, caption: req.caption, ...(placement === "story" ? { media_type: "STORIES" } : {}) };
        creationId = await createContainer(fields);
        await waitForContainer(creationId);
      } else {
        const childIds: string[] = [];
        for (const item of req.media) {
          const childId = await createContainer(
            item.type === "video"
              ? { video_url: item.url, media_type: "VIDEO", is_carousel_item: "true" }
              : { image_url: item.url, is_carousel_item: "true" },
          );
          await waitForContainer(childId);
          childIds.push(childId);
        }
        creationId = await createContainer({
          media_type: "CAROUSEL",
          children: childIds.join(","),
          caption: req.caption,
        });
        await waitForContainer(creationId);
      }

      const pubRes = await metaGraphJson<{ id?: string }>(cfg.fetch, `${base}/media_publish`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ creation_id: creationId, access_token: accessToken }),
      });
      if (!pubRes.ok || !pubRes.data.id) {
        throw socialError("PLATFORM_REJECTED", "Instagram did not publish the post.");
      }
      return { providerPostId: pubRes.data.id, url: null };
    },

    async check({ accessToken, providerAccountId }) {
      const result = await checkMetaTokenHealth({
        fetch: cfg.fetch,
        graphVersion: cfg.graphVersion,
        appId: cfg.appId,
        appSecret: cfg.appSecret,
        platform: "instagram",
        accessToken,
        providerAccountId,
      });
      if (!result.ok && !result.transient) throw socialError("AUTH_EXPIRED");
      if (!result.ok && result.transient) throw socialError("PROVIDER_DOWN");
      return "active";
    },
  };
}
