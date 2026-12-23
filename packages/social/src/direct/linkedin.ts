import { socialError } from "../errors";
import type { MediaItem } from "../types";
import { errorForStatus, expiryFrom, form, goLive, pause, scopesOf, send, sendJson } from "./http";
import type { FetchLike, PlatformAdapter, TokenSet } from "./types";

const SCOPES = "openid profile w_member_social";

export interface LinkedInConfig {
  clientId: string;
  clientSecret: string;
  /** LinkedIn's dated API version header (YYYYMM). */
  apiVersion: string;
  fetch: FetchLike;
  now: () => Date;
  /** Waiting between processing checks; tests pass their own. */
  sleep?: (ms: number) => Promise<void>;
}

/** A stuck post is picked up again after ten minutes, so the wait for processing stops at four. */
const PROCESSING_CHECK_EVERY_MS = 5_000;
const PROCESSING_CHECKS = 48;

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

/**
 * LinkedIn personal profile, through LinkedIn's own OAuth and Posts API.
 * Text, pictures, one video or one PDF document
 * (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api and .../documents-api).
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

  const sleep = cfg.sleep ?? pause;
  const postJson = (accessToken: string, body: unknown): RequestInit => ({
    method: "POST",
    headers: { ...api(accessToken), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  async function download(media: MediaItem): Promise<ArrayBuffer> {
    const file = await send(cfg.fetch, media.url);
    if (!file.ok) throw socialError("MEDIA_INVALID");
    return file.arrayBuffer();
  }

  /**
   * LinkedIn processes video and documents after the upload. Wait until it says they are ready. If this login is not
   * allowed to read the status, carry on: LinkedIn then judges the post itself.
   */
  async function untilAvailable(accessToken: string, kind: "videos" | "documents", urn: string): Promise<void> {
    for (let asked = 1; ; asked++) {
      const res = await send(cfg.fetch, `https://api.linkedin.com/rest/${kind}/${encodeURIComponent(urn)}`, { headers: api(accessToken) });
      if (res.status === 403 || res.status === 404) return;
      if (!res.ok) throw errorForStatus(res.status, "LinkedIn upload status");
      const { status } = (await res.json().catch(() => ({}))) as { status?: string };
      if (status === "AVAILABLE") return;
      if (status === "PROCESSING_FAILED") throw socialError("MEDIA_INVALID", "LinkedIn could not process the file.");
      if (asked >= PROCESSING_CHECKS) throw socialError("PROVIDER_DOWN", "LinkedIn is still processing the file. We will try again shortly.");
      await sleep(PROCESSING_CHECK_EVERY_MS);
    }
  }

  async function uploadVideo(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const bytes = await download(media);
    const init = await sendJson<{
      value?: { video?: string; uploadToken?: string; uploadInstructions?: { uploadUrl?: string; firstByte?: number; lastByte?: number }[] };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=initializeUpload",
      postJson(accessToken, { initializeUploadRequest: { owner, fileSizeBytes: bytes.byteLength, uploadCaptions: false, uploadThumbnail: false } }),
      "LinkedIn video upload",
    );
    const { video, uploadToken, uploadInstructions = [] } = init.value ?? {};
    if (!video || uploadInstructions.length === 0) throw socialError("PROVIDER_DOWN");

    const uploadedPartIds: string[] = [];
    for (const part of uploadInstructions) {
      if (!part.uploadUrl || part.firstByte === undefined || part.lastByte === undefined) throw socialError("PROVIDER_DOWN");
      const put = await send(cfg.fetch, part.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes.slice(part.firstByte, part.lastByte + 1),
      });
      if (!put.ok) throw errorForStatus(put.status, "LinkedIn video upload");
      const etag = put.headers.get("etag");
      if (!etag) throw socialError("PROVIDER_DOWN");
      uploadedPartIds.push(etag);
    }

    const done = await send(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=finalizeUpload",
      postJson(accessToken, { finalizeUploadRequest: { video, uploadToken: uploadToken ?? "", uploadedPartIds } }),
    );
    if (!done.ok) throw errorForStatus(done.status, "LinkedIn video upload");
    await untilAvailable(accessToken, "videos", video);
    return video;
  }

  async function uploadDocument(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const bytes = await download(media);
    const init = await sendJson<{ value?: { uploadUrl?: string; document?: string } }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/documents?action=initializeUpload",
      postJson(accessToken, { initializeUploadRequest: { owner } }),
      "LinkedIn document upload",
    );
    const { uploadUrl, document } = init.value ?? {};
    if (!uploadUrl || !document) throw socialError("PROVIDER_DOWN");
    const put = await send(cfg.fetch, uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${accessToken}` }, body: bytes });
    if (!put.ok) throw errorForStatus(put.status, "LinkedIn document upload");
    await untilAvailable(accessToken, "documents", document);
    return document;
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
      const pictures = req.media.filter((m) => m.type === "image");
      if (req.media.length > 1 && pictures.length !== req.media.length) {
        throw socialError("MEDIA_INVALID", "LinkedIn takes images, or one video, or one PDF per post.");
      }
      const author = `urn:li:person:${providerAccountId}`;
      const only = req.media.length === 1 ? req.media[0]! : null;

      let content: Record<string, unknown> | undefined;
      if (only?.type === "video") {
        content = { media: { id: await uploadVideo(accessToken, author, only) } };
      } else if (only?.type === "pdf") {
        const title = (req.caption.split("\n")[0] ?? "").trim().slice(0, 100) || "Document";
        content = { media: { id: await uploadDocument(accessToken, author, only), title } };
      } else {
        const images: string[] = [];
        for (const m of pictures) images.push(await uploadImage(accessToken, author, m));
        if (images.length === 1) content = { media: { id: images[0] } };
        else if (images.length > 1) content = { multiImage: { images: images.map((id) => ({ id })) } };
      }

      const res = await goLive(
        cfg.fetch,
        "https://api.linkedin.com/rest/posts",
        postJson(accessToken, {
          author,
          commentary: req.caption,
          visibility: "PUBLIC",
          distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: false,
          ...(content ? { content } : {}),
        }),
        "LinkedIn post",
      );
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
