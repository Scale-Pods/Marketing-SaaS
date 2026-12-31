import { createHmac } from "node:crypto";
import { socialError, type SocialError } from "../errors";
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
  /** Waiting between processing checks; tests pass their own. */
  sleep?: (ms: number) => Promise<void>;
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

// ---------------------------------------------------------------------------------------------------------------------
// Publishing

/** Meta's "slow down" codes: the call was turned away, so it is safe to make again later. */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);
/** Meta's "something went wrong on our side" codes. */
const TRANSIENT_CODES = new Set([1, 2]);

type GraphReply = Awaited<ReturnType<typeof metaGraphJson<{ id?: string; post_id?: string; status_code?: string }>>>;

/** What a refused publishing call means: try again later, reconnect the channel, or tell the customer. */
function publishError(res: GraphReply, what: string, appSecret: string): SocialError {
  const code = res.data.error?.code ?? 0;
  const detail = refusal(res, appSecret);
  if (code === 190 || res.status === 401) return socialError("AUTH_EXPIRED", undefined, detail);
  if (res.status === 429 || RATE_LIMIT_CODES.has(code)) return socialError("RATE_LIMITED", undefined, detail);
  if (res.status >= 500 || TRANSIENT_CODES.has(code)) return socialError("PROVIDER_DOWN", undefined, detail);
  if (res.status === 403 || code === 10 || (code >= 200 && code < 300)) {
    return socialError("PLATFORM_REJECTED", `${what} Meta refused permission: reconnect the channel and accept every permission it asks for.`, detail);
  }
  return socialError("PLATFORM_REJECTED", what, detail);
}

/** Pages of 50 read per post: enough for a busy post without unbounded work. */
const COMMENT_PAGES = 4;
/** Pages of 50 looked through for a pasted post link: the newest 500 posts. */
const MEDIA_PAGES = 10;
interface GraphMedia {
  id?: string;
  permalink?: string;
  caption?: string;
}
const UNCONFIRMED = "Instagram did not confirm the message. Check the inbox before you retry, so nobody gets it twice.";

interface GraphComment {
  id?: string;
  text?: string;
  timestamp?: string;
  username?: string;
  from?: { id?: string; username?: string };
}

/**
 * Comments on an Instagram post, and the two ways of answering one. Needs instagram_manage_comments, and
 * instagram_manage_messages for the private reply: both are set in the Meta app's login configuration.
 */
function commenting(cfg: MetaConfig, accessToken: string) {
  const base = `https://graph.facebook.com/${cfg.graphVersion}`;
  const signed = () => new URLSearchParams({ access_token: accessToken, appsecret_proof: computeAppSecretProof(accessToken, cfg.appSecret) });

  /**
   * A send that cannot be taken back. When it is not known whether it went out (no answer, a server error, an answer
   * with no id) it is UNKNOWN and never retried by itself.
   */
  const send = async (path: string, init: RequestInit, what: string): Promise<{ id?: string; message_id?: string }> => {
    let res: Awaited<ReturnType<typeof metaGraphJson<{ id?: string; message_id?: string }>>>;
    try {
      res = await metaGraphJson<{ id?: string; message_id?: string }>(cfg.fetch, `${base}/${path}?${signed()}`, init);
    } catch {
      throw socialError("UNKNOWN", UNCONFIRMED);
    }
    if (!res.ok) {
      const problem = publishError(res, what, cfg.appSecret);
      throw problem.code === "PROVIDER_DOWN" ? socialError("UNKNOWN", UNCONFIRMED, refusal(res, cfg.appSecret)) : problem;
    }
    if (!res.data.id && !res.data.message_id) throw socialError("UNKNOWN", UNCONFIRMED);
    return res.data;
  };

  return {
    async list(mediaId: string, ownId: string) {
      const found: GraphComment[] = [];
      const query = signed();
      query.set("fields", "id,text,timestamp,username,from");
      query.set("limit", "50");
      let url: string | undefined = `${base}/${mediaId}/comments?${query}`;
      for (let page = 0; url && page < COMMENT_PAGES; page++) {
        const res: Awaited<ReturnType<typeof metaGraphJson<{ data?: GraphComment[]; paging?: { next?: string } }>>> = await metaGraphJson<{ data?: GraphComment[]; paging?: { next?: string } }>(cfg.fetch, url);
        if (!res.ok) throw publishError(res, "Instagram did not give the comments.", cfg.appSecret);
        found.push(...(res.data.data ?? []));
        // The address of the next page comes from the answer: only Meta's own is followed, since it carries the token.
        const next = res.data.paging?.next;
        url = next?.startsWith("https://graph.facebook.com/") ? next : undefined;
      }
      return found.flatMap((c) => {
        const at = c.timestamp ? Date.parse(c.timestamp) : Number.NaN;
        if (!c.id || Number.isNaN(at)) return [];
        const username = c.from?.username ?? c.username ?? "";
        return [{ commentId: c.id, commenterId: c.from?.id ?? username, username, text: c.text ?? "", commentedAt: new Date(at).toISOString(), fromSelf: c.from?.id === ownId }];
      });
    },
    /** The account's own posts, newest first, until the one with this short code turns up. */
    async find(accountId: string, shortcode: string): Promise<{ providerPostId: string; caption: string } | null> {
      const query = signed();
      query.set("fields", "id,permalink,caption");
      query.set("limit", "50");
      let url: string | undefined = `${base}/${accountId}/media?${query}`;
      for (let page = 0; url && page < MEDIA_PAGES; page++) {
        const res: Awaited<ReturnType<typeof metaGraphJson<{ data?: GraphMedia[]; paging?: { next?: string } }>>> = await metaGraphJson<{ data?: GraphMedia[]; paging?: { next?: string } }>(cfg.fetch, url);
        if (!res.ok) throw publishError(res, "Instagram did not give the posts.", cfg.appSecret);
        const hit = (res.data.data ?? []).find((m) => m.id && m.permalink?.split("?")[0]?.replace(/\/$/, "").endsWith(`/${shortcode}`));
        if (hit) return { providerPostId: hit.id!, caption: hit.caption ?? "" };
        // Same rule as for comments: only Meta's own next-page address is followed, since it carries the token.
        const next = res.data.paging?.next;
        url = next?.startsWith("https://graph.facebook.com/") ? next : undefined;
      }
      return null;
    },
    async privateReply(accountId: string, commentId: string, message: string): Promise<{ messageId: string }> {
      const out = await send(
        `${accountId}/messages`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipient: { comment_id: commentId }, message: { text: message } }) },
        "Instagram did not accept the message.",
      );
      return { messageId: out.message_id ?? out.id! };
    },
    async publicReply(commentId: string, message: string): Promise<{ replyId: string }> {
      const out = await send(
        `${commentId}/replies`,
        { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ message }) },
        "Instagram did not accept the reply.",
      );
      return { replyId: out.id! };
    },
  };
}

/** The calls one post needs, all signed with the app secret proof. */
function publisher(cfg: MetaConfig, accessToken: string) {
  const base = `https://graph.facebook.com/${cfg.graphVersion}`;
  const signed = { access_token: accessToken, appsecret_proof: computeAppSecretProof(accessToken, cfg.appSecret) };
  const send = (path: string, fields: Record<string, string>) =>
    metaGraphJson<{ id?: string; post_id?: string }>(cfg.fetch, `${base}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...fields, ...signed }),
    });

  return {
    /** A step nobody can see yet (an upload, a container): any failure that may pass is safe to retry. */
    async prepare(path: string, fields: Record<string, string>, what: string): Promise<string> {
      const res = await send(path, fields);
      if (!res.ok) throw publishError(res, what, cfg.appSecret);
      if (!res.data.id) throw socialError("PROVIDER_DOWN");
      return res.data.id;
    },

    /**
     * The step that puts the post online. When its outcome is unknown (the connection dropped, a server error, an
     * answer with no id) the post may already be live, so it is never retried: UNKNOWN asks the customer to look.
     */
    async goLive(path: string, fields: Record<string, string>, what: string): Promise<{ id?: string; post_id?: string }> {
      let res: Awaited<ReturnType<typeof send>>;
      try {
        res = await send(path, fields);
      } catch {
        throw socialError("UNKNOWN");
      }
      if (!res.ok) {
        const code = res.data.error?.code ?? 0;
        const turnedAway = res.status === 429 || RATE_LIMIT_CODES.has(code);
        if (!turnedAway && (res.status >= 500 || TRANSIENT_CODES.has(code))) throw socialError("UNKNOWN", undefined, refusal(res, cfg.appSecret));
        throw publishError(res, what, cfg.appSecret);
      }
      if (!res.data.id && !res.data.post_id) throw socialError("UNKNOWN");
      return res.data;
    },

    async status(containerId: string): Promise<string | undefined> {
      const url = new URL(`${base}/${containerId}`);
      url.search = new URLSearchParams({ fields: "status_code", ...signed }).toString();
      const res: GraphReply = await metaGraphJson<{ status_code?: string }>(cfg.fetch, url.toString());
      if (!res.ok) throw publishError(res, "Instagram could not check the media.", cfg.appSecret);
      return res.data.status_code;
    },
  };
}

/** Instagram processes pictures and video before they can be posted: six minutes in all for one post. */
const IG_CHECK_EVERY_MS = 5_000;
const IG_CHECKS_PER_POST = 72;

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

      const meta = publisher(cfg, accessToken);
      const page = providerAccountId;
      const posted = (id: string) => ({ providerPostId: id, url: `https://www.facebook.com/${id}` });

      if (videos.length === 1) {
        const res = await meta.goLive(`${page}/videos`, { file_url: videos[0]!.url, description: req.caption }, "Facebook did not accept the video post.");
        return posted((res.id ?? res.post_id)!);
      }
      if (images.length === 1) {
        const res = await meta.goLive(`${page}/photos`, { url: images[0]!.url, caption: req.caption }, "Facebook did not accept the photo post.");
        return posted((res.post_id ?? res.id)!);
      }

      const fields: Record<string, string> = { message: req.caption };
      if (images.length > 1) {
        const attached: Array<{ media_fbid: string }> = [];
        for (const img of images) {
          attached.push({ media_fbid: await meta.prepare(`${page}/photos`, { url: img.url, published: "false" }, "Facebook did not accept one of the images.") });
        }
        fields.attached_media = JSON.stringify(attached);
      }
      const res = await meta.goLive(`${page}/feed`, fields, "Facebook did not accept the post.");
      return posted((res.id ?? res.post_id)!);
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

      const meta = publisher(cfg, accessToken);
      const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
      const account = providerAccountId;
      let checks = 0;

      const ready = async (containerId: string) => {
        for (;;) {
          const code = await meta.status(containerId);
          if (code === "FINISHED") return containerId;
          if (code === "ERROR" || code === "EXPIRED") throw socialError("MEDIA_INVALID", "Instagram could not process the media.");
          if (++checks >= IG_CHECKS_PER_POST) throw socialError("PROVIDER_DOWN", "Instagram is still processing the media. We will try again shortly.");
          await sleep(IG_CHECK_EVERY_MS);
        }
      };
      const container = async (fields: Record<string, string>) => ready(await meta.prepare(`${account}/media`, fields, "Instagram did not accept the media."));

      let creationId: string;
      const story = req.options.placement === "story";
      // For the post as a whole: Instagram does not take it on one picture of a carousel.
      const label: Record<string, string> = req.madeWithAi ? { is_ai_generated: "true" } : {};

      if (req.media.length === 1) {
        const item = req.media[0]!;
        creationId = await container(
          item.type === "video"
            ? { video_url: item.url, media_type: story ? "STORIES" : "REELS", caption: req.caption, ...label }
            : { image_url: item.url, caption: req.caption, ...(story ? { media_type: "STORIES" } : {}), ...label },
        );
      } else {
        const childIds: string[] = [];
        for (const item of req.media) {
          childIds.push(
            await container(item.type === "video" ? { video_url: item.url, media_type: "VIDEO", is_carousel_item: "true" } : { image_url: item.url, is_carousel_item: "true" }),
          );
        }
        creationId = await container({ media_type: "CAROUSEL", children: childIds.join(","), caption: req.caption, ...label });
      }

      const res = await meta.goLive(`${account}/media_publish`, { creation_id: creationId }, "Instagram did not publish the post.");
      return { providerPostId: (res.id ?? res.post_id)!, url: null };
    },

    comments: ({ accessToken, providerAccountId, providerPostId }) => commenting(cfg, accessToken).list(providerPostId, providerAccountId),
    findPost: ({ accessToken, providerAccountId, shortcode }) => commenting(cfg, accessToken).find(providerAccountId, shortcode),
    dm: ({ accessToken, providerAccountId, commentId, message }) => commenting(cfg, accessToken).privateReply(providerAccountId, commentId, message),
    reply: ({ accessToken, commentId, message }) => commenting(cfg, accessToken).publicReply(commentId, message),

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
