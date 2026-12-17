import { ProviderOAuthError, type SocialProvider } from "./types.ts";

/**
 * Meta Graph API version verified from:
 * https://developers.facebook.com/docs/graph-api/changelog (v27.0 released Nov 4, 2026)
 */
const DEFAULT_META_GRAPH_VERSION = "v27.0";

const REQUIRED_PERMISSIONS = [
  "pages_show_list",
  "pages_manage_posts",
  "pages_read_engagement",
] as const;

export interface MetaPageItem {
  id: string;
  name: string;
  category?: string;
  access_token?: string;
  tasks?: string[];
}

export interface MetaPageSummary {
  id: string;
  name: string;
  category: string | null;
}

export interface MetaInstagramAccountItem {
  id: string;
  username?: string;
  permitted_roles?: string[];
}

export interface MetaInstagramAccountSummary {
  id: string;
  username: string | null;
}

function requireEnv(name: string): string {
  const val = Deno.env.get(name)?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

export function getMetaGraphVersion(): string {
  return Deno.env.get("META_GRAPH_VERSION")?.trim() || DEFAULT_META_GRAPH_VERSION;
}

/** Compute HMAC-SHA256(accessToken, appSecret) hex digest for Meta appsecret_proof. */
export async function computeAppSecretProof(
  accessToken: string,
  appSecret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(accessToken),
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Shared Meta Graph API fetch helper.
 * Never logs or throws URLs, query strings, tokens, codes, or secrets.
 * Logs only HTTP status and Meta's error code/type from JSON.
 */
async function metaGraphFetch<T>(
  pathOrNextUrl: string,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(pathOrNextUrl, init);
  } catch {
    // fetch() errors can embed the request URL/query string — throw a generic error only.
    throw new Error("Meta Graph request failed due to a network error");
  }

  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: number; type?: string };
  };

  if (!res.ok) {
    console.error("Meta Graph API error", {
      status: res.status,
      code: data.error?.code ?? null,
      type: data.error?.type ?? null,
    });
    throw new Error(`Meta Graph request failed (${res.status})`);
  }

  return data as T;
}

export async function assertFacebookPermissions(userToken: string): Promise<void> {
  const v = getMetaGraphVersion();
  const appSecret = requireEnv("META_APP_SECRET");
  const proof = await computeAppSecretProof(userToken, appSecret);

  const url = new URL(`https://graph.facebook.com/${v}/me/permissions`);
  url.searchParams.set("access_token", userToken);
  url.searchParams.set("appsecret_proof", proof);

  const res = await metaGraphFetch<{
    data?: Array<{ permission?: string; status?: string }>;
  }>(url.toString());

  const granted = new Set(
    (res.data ?? [])
      .filter((p) => p.status === "granted" && typeof p.permission === "string")
      .map((p) => p.permission as string),
  );

  for (const perm of REQUIRED_PERMISSIONS) {
    if (!granted.has(perm)) {
      throw new ProviderOAuthError(
        "partial_permissions",
        "Required Facebook Page permissions were not granted",
      );
    }
  }
}

/**
 * Fetch all /me/accounts pages with paging and appsecret_proof.
 * https://developers.facebook.com/docs/pages-api/get-started
 */
export async function fetchAllMetaPages(userToken: string): Promise<MetaPageItem[]> {
  const v = getMetaGraphVersion();
  const appSecret = requireEnv("META_APP_SECRET");
  const proof = await computeAppSecretProof(userToken, appSecret);

  const firstUrl = new URL(`https://graph.facebook.com/${v}/me/accounts`);
  firstUrl.searchParams.set("fields", "id,name,category,access_token,tasks");
  firstUrl.searchParams.set("limit", "100");
  firstUrl.searchParams.set("access_token", userToken);
  firstUrl.searchParams.set("appsecret_proof", proof);

  const pages: MetaPageItem[] = [];
  let nextUrl: string | undefined = firstUrl.toString();

  for (let i = 0; i < 20 && nextUrl; i++) {
    const pageRes: {
      data?: MetaPageItem[];
      paging?: { next?: string };
    } = await metaGraphFetch(nextUrl);
    if (Array.isArray(pageRes.data)) {
      pages.push(...pageRes.data);
    }
    nextUrl = pageRes.paging?.next;
  }

  return pages;
}

export function filterCreatablePages(pages: MetaPageItem[]): MetaPageItem[] {
  return pages.filter(
    (p) =>
      typeof p.id === "string" &&
      p.id.length > 0 &&
      Array.isArray(p.tasks) &&
      p.tasks.includes("CREATE_CONTENT"),
  );
}

/**
 * Fetch assigned Instagram Professional accounts via Unified Login System User token.
 * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide
 */
export async function fetchAssignedInstagramAccounts(
  systemUserToken: string,
): Promise<MetaInstagramAccountSummary[]> {
  const v = getMetaGraphVersion();
  const appSecret = requireEnv("META_APP_SECRET");
  const proof = await computeAppSecretProof(systemUserToken, appSecret);

  const firstUrl = new URL(`https://graph.facebook.com/${v}/me/assigned_instagram_accounts`);
  firstUrl.searchParams.set("fields", "id,username,permitted_roles");
  firstUrl.searchParams.set("limit", "100");
  firstUrl.searchParams.set("access_token", systemUserToken);
  firstUrl.searchParams.set("appsecret_proof", proof);

  const rawItems: MetaInstagramAccountItem[] = [];
  let nextUrl: string | undefined = firstUrl.toString();

  for (let i = 0; i < 20 && nextUrl; i++) {
    const res: {
      data?: MetaInstagramAccountItem[];
      paging?: { next?: string };
    } = await metaGraphFetch(nextUrl);
    if (Array.isArray(res.data)) {
      rawItems.push(...res.data);
    }
    nextUrl = res.paging?.next;
  }

  const results: MetaInstagramAccountSummary[] = [];
  for (const item of rawItems) {
    if (typeof item.id !== "string" || !item.id) continue;
    let username = typeof item.username === "string" && item.username.length > 0
      ? item.username
      : null;

    if (!username) {
      const nodeUrl = new URL(`https://graph.facebook.com/${v}/${item.id}`);
      nodeUrl.searchParams.set("fields", "id,username");
      nodeUrl.searchParams.set("access_token", systemUserToken);
      nodeUrl.searchParams.set("appsecret_proof", proof);
      const node = await metaGraphFetch<{ id?: string; username?: string }>(nodeUrl.toString())
        .catch(() => ({ username: undefined }));
      if (typeof node.username === "string" && node.username.length > 0) {
        username = node.username;
      }
    }

    results.push({ id: item.id, username });
  }

  return results;
}

export const facebook: SocialProvider = {
  platform: "facebook",

  /**
   * Facebook Login for Business uses config_id instead of scope, and requires
   * override_default_response_type=true when requesting response_type=code:
   * https://developers.facebook.com/docs/facebook-login/facebook-login-for-business
   */
  getConnectUrl({ state, redirectUri }) {
    const v = getMetaGraphVersion();
    const u = new URL(`https://www.facebook.com/${v}/dialog/oauth`);
    u.searchParams.set("client_id", requireEnv("META_APP_ID"));
    u.searchParams.set("config_id", requireEnv("META_CONFIG_ID"));
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("override_default_response_type", "true");
    return u.toString();
  },

  /**
   * Exchange authorization code for a short-lived user token, then exchange for
   * a long-lived user token BEFORE calling /me/accounts so returned Page tokens
   * do not expire on a timer (POST form body keeps secrets out of URLs):
   * https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
   * https://developers.facebook.com/docs/pages-api/get-started
   */
  async exchangeCode({ code, redirectUri }) {
    const v = getMetaGraphVersion();
    const appId = requireEnv("META_APP_ID");
    const appSecret = requireEnv("META_APP_SECRET");
    const tokenEndpoint = `https://graph.facebook.com/${v}/oauth/access_token`;

    const shortRes = await metaGraphFetch<{
      access_token?: string;
      expires_in?: number;
    }>(tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      }),
    });

    if (!shortRes.access_token) {
      throw new Error("Meta token exchange returned no access token");
    }

    const longRes = await metaGraphFetch<{
      access_token?: string;
      expires_in?: number;
    }>(tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "fb_exchange_token",
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortRes.access_token,
      }),
    });

    const userToken = longRes.access_token ?? shortRes.access_token;
    await assertFacebookPermissions(userToken);

    return {
      accessToken: userToken,
      expiresIn: longRes.expires_in ?? shortRes.expires_in,
      scope: REQUIRED_PERMISSIONS.join(","),
    };
  },

  async getAccountInfo() {
    throw new Error("Facebook uses two-phase Page selection");
  },
};

export const instagram: SocialProvider = {
  platform: "instagram",

  /**
   * Unified Login uses Facebook Login for Business with META_CONFIG_ID_INSTAGRAM:
   * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide
   * https://developers.facebook.com/docs/facebook-login/facebook-login-for-business
   */
  getConnectUrl({ state, redirectUri }) {
    const v = getMetaGraphVersion();
    const u = new URL(`https://www.facebook.com/${v}/dialog/oauth`);
    u.searchParams.set("client_id", requireEnv("META_APP_ID"));
    u.searchParams.set("config_id", requireEnv("META_CONFIG_ID_INSTAGRAM"));
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("override_default_response_type", "true");
    return u.toString();
  },

  /**
   * Exchange code for a Business Integration System User access token (Expiration: Never).
   * POST form body keeps client_secret and code out of URLs.
   */
  async exchangeCode({ code, redirectUri }) {
    const v = getMetaGraphVersion();
    const appId = requireEnv("META_APP_ID");
    const appSecret = requireEnv("META_APP_SECRET");
    const tokenEndpoint = `https://graph.facebook.com/${v}/oauth/access_token`;

    const tokenRes = await metaGraphFetch<{ access_token?: string }>(tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      }),
    });

    if (!tokenRes.access_token) {
      throw new Error("Meta token exchange returned no access token");
    }

    return {
      accessToken: tokenRes.access_token,
    };
  },

  async getAccountInfo() {
    throw new Error("Instagram uses two-phase account selection");
  },
};
