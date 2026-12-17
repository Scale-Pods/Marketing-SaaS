import { socialError } from "../errors";
import type { MediaItem } from "../types";
import { errorForStatus, expiryFrom, form, scopesOf, send, sendJson } from "./http";
import type { FetchLike, PlatformAdapter, TokenSet } from "./types";

const SCOPES = "openid profile w_member_social";

export interface LinkedInConfig {
  clientId: string;
  clientSecret: string;
  /** LinkedIn's dated API version header (YYYYMM). */
  apiVersion: string;
  fetch: FetchLike;
  now: () => Date;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

/**
 * LinkedIn personal profile, through LinkedIn's own OAuth and Posts API.
 * Text and images. Video and documents are refused with a clear message until they are built.
 * LinkedIn only issues refresh tokens to approved partners; without one, the connection lasts about 60 days and
 * then needs a reconnect (the daily health check flags it).
 */
export function linkedinAdapter(cfg: LinkedInConfig): PlatformAdapter {
  const api = (accessToken: string): Record<string, string> => ({
    Authorization: `Bearer ${accessToken}`,
    "Linkedin-Version": cfg.apiVersion,
    "X-Restli-Protocol-Version": "2.0.0",
  });

  function toTokens(d: TokenResponse): TokenSet {
    if (!d.access_token) throw socialError("PROVIDER_DOWN");
    return { accessToken: d.access_token, refreshToken: d.refresh_token ?? null, expiresAt: expiryFrom(d.expires_in, cfg.now), scopes: scopesOf(d.scope) };
  }

  async function uploadImage(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const init = await sendJson<{ value?: { uploadUrl?: string; image?: string } }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/images?action=initializeUpload",
      { method: "POST", headers: { ...api(accessToken), "Content-Type": "application/json" }, body: JSON.stringify({ initializeUploadRequest: { owner } }) },
      "LinkedIn image upload",
    );
    const uploadUrl = init.value?.uploadUrl;
    const imageUrn = init.value?.image;
    if (!uploadUrl || !imageUrn) throw socialError("PROVIDER_DOWN");

    const file = await send(cfg.fetch, media.url);
    if (!file.ok) throw socialError("MEDIA_INVALID");
    const bytes = await file.arrayBuffer();
    const put = await send(cfg.fetch, uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${accessToken}` }, body: bytes });
    if (!put.ok) throw errorForStatus(put.status, "LinkedIn image upload");
    return imageUrn;
  }

  return {
    platform: "linkedin",

    connectUrl({ state, redirectUri }) {
      const u = new URL("https://www.linkedin.com/oauth/v2/authorization");
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", cfg.clientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("state", state);
      u.searchParams.set("scope", SCOPES);
      return u.toString();
    },

    async connect({ code, redirectUri }) {
      const t = await sendJson<TokenResponse>(
        cfg.fetch,
        "https://www.linkedin.com/oauth/v2/accessToken",
        form({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret }),
        "LinkedIn sign-in",
      );
      const tokens = toTokens(t);
      const me = await sendJson<{ sub?: string; name?: string; picture?: string }>(
        cfg.fetch,
        "https://api.linkedin.com/v2/userinfo",
        { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
        "LinkedIn profile",
      );
      if (!me.sub) throw socialError("PLATFORM_REJECTED", "LinkedIn did not say which profile this is. Try connecting again.");
      return {
        account: { providerAccountId: me.sub, platform: "linkedin", displayName: me.name ?? "LinkedIn member", avatarUrl: me.picture ?? null },
        tokens,
      };
    },

    async refresh(refreshToken) {
      const t = await send(
        cfg.fetch,
        "https://www.linkedin.com/oauth/v2/accessToken",
        form({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret }),
      );
      if (t.status === 400 || t.status === 401) throw socialError("AUTH_EXPIRED");
      if (!t.ok) throw errorForStatus(t.status, "LinkedIn token refresh");
      return toTokens((await t.json()) as TokenResponse);
    },

    async publish({ accessToken, providerAccountId, req }) {
      if (req.media.some((m) => m.type !== "image")) {
        throw socialError("MEDIA_INVALID", "LinkedIn video and documents are not supported yet. Post text or images.");
      }
      const author = `urn:li:person:${providerAccountId}`;
      const images: string[] = [];
      for (const m of req.media) images.push(await uploadImage(accessToken, author, m));

      const body: Record<string, unknown> = {
        author,
        commentary: req.caption,
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      };
      if (images.length === 1) body.content = { media: { id: images[0] } };
      else if (images.length > 1) body.content = { multiImage: { images: images.map((id) => ({ id })) } };

      const res = await send(cfg.fetch, "https://api.linkedin.com/rest/posts", {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw errorForStatus(res.status, "LinkedIn post");
      const urn = res.headers.get("x-restli-id");
      if (!urn) throw socialError("UNKNOWN"); // sent, but LinkedIn gave no id: do not guess, do not repost blindly
      return { providerPostId: urn, url: `https://www.linkedin.com/feed/update/${urn}` };
    },

    async check({ accessToken }) {
      const res = await send(cfg.fetch, "https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw errorForStatus(res.status, "LinkedIn check");
      return "active";
    },

    async revoke({ accessToken }) {
      await send(cfg.fetch, "https://www.linkedin.com/oauth/v2/revoke", form({ client_id: cfg.clientId, client_secret: cfg.clientSecret, token: accessToken }));
    },
  };
}
