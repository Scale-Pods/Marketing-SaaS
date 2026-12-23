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
    async function uploadVideo(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download video for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: Array<{ uploadUrl?: string; firstByte?: number; lastByte?: number }>;
      };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          initializeUploadRequest: {
            owner,
            fileSizeBytes: bytes.byteLength,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
      },
      "LinkedIn video init",
    );

    const videoUrn = init.value?.video;
    const instructions = init.value?.uploadInstructions ?? [];
    if (!videoUrn || instructions.length === 0) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return video upload instructions.");
    }

    const uploadedPartIds: string[] = [];
    for (const part of instructions) {
      if (!part.uploadUrl || part.firstByte === undefined || part.lastByte === undefined) {
        throw socialError("PROVIDER_DOWN", "LinkedIn returned incomplete video upload instructions.");
      }
      const chunk = bytes.subarray(part.firstByte, part.lastByte + 1);
      const putRes = await send(cfg.fetch, part.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: chunk,
      });
      if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn video upload");
      const etag = putRes.headers.get("etag");
      if (etag) uploadedPartIds.push(etag);
    }

    await sendJson(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=finalizeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken: init.value?.uploadToken ?? "",
            uploadedPartIds,
          },
        }),
      },
      "LinkedIn video finalize",
    );

    return videoUrn;
  }

  async function uploadDocument(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download document for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: { uploadUrl?: string; document?: string };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/documents?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({ initializeUploadRequest: { owner } }),
      },
      "LinkedIn document init",
    );

    const uploadUrl = init.value?.uploadUrl;
    const docUrn = init.value?.document;
    if (!uploadUrl || !docUrn) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return document upload details.");
    }

    const putRes = await send(cfg.fetch, uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: bytes,
    });
    if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn document upload");
    return docUrn;
  }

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

  async function uploadVideo(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download video for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: Array<{ uploadUrl?: string; firstByte?: number; lastByte?: number }>;
      };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          initializeUploadRequest: {
            owner,
            fileSizeBytes: bytes.byteLength,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
      },
      "LinkedIn video init",
    );

    const videoUrn = init.value?.video;
    const instructions = init.value?.uploadInstructions ?? [];
    if (!videoUrn || instructions.length === 0) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return video upload instructions.");
    }

    const uploadedPartIds: string[] = [];
    for (const part of instructions) {
      if (!part.uploadUrl || part.firstByte === undefined || part.lastByte === undefined) {
        throw socialError("PROVIDER_DOWN", "LinkedIn returned incomplete video upload instructions.");
      }
      const chunk = bytes.subarray(part.firstByte, part.lastByte + 1);
      const putRes = await send(cfg.fetch, part.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: chunk,
      });
      if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn video upload");
      const etag = putRes.headers.get("etag");
      if (etag) uploadedPartIds.push(etag);
    }

    await sendJson(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=finalizeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken: init.value?.uploadToken ?? "",
            uploadedPartIds,
          },
        }),
      },
      "LinkedIn video finalize",
    );

    return videoUrn;
  }

  async function uploadDocument(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download document for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: { uploadUrl?: string; document?: string };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/documents?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({ initializeUploadRequest: { owner } }),
      },
      "LinkedIn document init",
    );

    const uploadUrl = init.value?.uploadUrl;
    const docUrn = init.value?.document;
    if (!uploadUrl || !docUrn) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return document upload details.");
    }

    const putRes = await send(cfg.fetch, uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: bytes,
    });
    if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn document upload");
    return docUrn;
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
      async function uploadVideo(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download video for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: Array<{ uploadUrl?: string; firstByte?: number; lastByte?: number }>;
      };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          initializeUploadRequest: {
            owner,
            fileSizeBytes: bytes.byteLength,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
      },
      "LinkedIn video init",
    );

    const videoUrn = init.value?.video;
    const instructions = init.value?.uploadInstructions ?? [];
    if (!videoUrn || instructions.length === 0) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return video upload instructions.");
    }

    const uploadedPartIds: string[] = [];
    for (const part of instructions) {
      if (!part.uploadUrl || part.firstByte === undefined || part.lastByte === undefined) {
        throw socialError("PROVIDER_DOWN", "LinkedIn returned incomplete video upload instructions.");
      }
      const chunk = bytes.subarray(part.firstByte, part.lastByte + 1);
      const putRes = await send(cfg.fetch, part.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: chunk,
      });
      if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn video upload");
      const etag = putRes.headers.get("etag");
      if (etag) uploadedPartIds.push(etag);
    }

    await sendJson(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=finalizeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken: init.value?.uploadToken ?? "",
            uploadedPartIds,
          },
        }),
      },
      "LinkedIn video finalize",
    );

    return videoUrn;
  }

  async function uploadDocument(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download document for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: { uploadUrl?: string; document?: string };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/documents?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({ initializeUploadRequest: { owner } }),
      },
      "LinkedIn document init",
    );

    const uploadUrl = init.value?.uploadUrl;
    const docUrn = init.value?.document;
    if (!uploadUrl || !docUrn) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return document upload details.");
    }

    const putRes = await send(cfg.fetch, uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: bytes,
    });
    if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn document upload");
    return docUrn;
  }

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
      const author = `urn:li:person:${providerAccountId}`;
      const videos = req.media.filter((m) => m.type === "video");
      const images = req.media.filter((m) => m.type === "image");
      const docs = req.media.filter((m) => m.type !== "image" && m.type !== "video");

      if (videos.length > 1 || docs.length > 1 || (videos.length > 0 && (images.length > 0 || docs.length > 0)) || (docs.length > 0 && images.length > 0)) {
        throw socialError("MEDIA_INVALID", "LinkedIn supports either images, a single video, or a single PDF document per post.");
      }

      const body: Record<string, unknown> = {
        author,
        commentary: req.caption,
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      };

      if (videos.length === 1) {
        const videoUrn = await uploadVideo(accessToken, author, videos[0]!);
        body.content = { media: { id: videoUrn } };
      } else if (docs.length === 1) {
        const docUrn = await uploadDocument(accessToken, author, docs[0]!);
        body.content = { media: { id: docUrn, title: "Document" } };
      } else if (images.length === 1) {
        const imageUrn = await uploadImage(accessToken, author, images[0]!);
        body.content = { media: { id: imageUrn } };
      } else if (images.length > 1) {
        const imageUrns: string[] = [];
        for (const m of images) imageUrns.push(await uploadImage(accessToken, author, m));
        body.content = { multiImage: { images: imageUrns.map((id) => ({ id })) } };
      }

      const res = await send(cfg.fetch, "https://api.linkedin.com/rest/posts", {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw errorForStatus(res.status, "LinkedIn post");
      const urn = res.headers.get("x-restli-id");
      if (!urn) throw socialError("UNKNOWN"); // sent, but LinkedIn gave no id: do not guess, do not repost blindly
      async function uploadVideo(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download video for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: Array<{ uploadUrl?: string; firstByte?: number; lastByte?: number }>;
      };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          initializeUploadRequest: {
            owner,
            fileSizeBytes: bytes.byteLength,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
      },
      "LinkedIn video init",
    );

    const videoUrn = init.value?.video;
    const instructions = init.value?.uploadInstructions ?? [];
    if (!videoUrn || instructions.length === 0) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return video upload instructions.");
    }

    const uploadedPartIds: string[] = [];
    for (const part of instructions) {
      if (!part.uploadUrl || part.firstByte === undefined || part.lastByte === undefined) {
        throw socialError("PROVIDER_DOWN", "LinkedIn returned incomplete video upload instructions.");
      }
      const chunk = bytes.subarray(part.firstByte, part.lastByte + 1);
      const putRes = await send(cfg.fetch, part.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: chunk,
      });
      if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn video upload");
      const etag = putRes.headers.get("etag");
      if (etag) uploadedPartIds.push(etag);
    }

    await sendJson(
      cfg.fetch,
      "https://api.linkedin.com/rest/videos?action=finalizeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken: init.value?.uploadToken ?? "",
            uploadedPartIds,
          },
        }),
      },
      "LinkedIn video finalize",
    );

    return videoUrn;
  }

  async function uploadDocument(accessToken: string, owner: string, media: MediaItem): Promise<string> {
    const mediaRes = await send(cfg.fetch, media.url);
    if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download document for LinkedIn.");
    const bytes = new Uint8Array(await mediaRes.arrayBuffer());

    const init = await sendJson<{
      value?: { uploadUrl?: string; document?: string };
    }>(
      cfg.fetch,
      "https://api.linkedin.com/rest/documents?action=initializeUpload",
      {
        method: "POST",
        headers: { ...api(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify({ initializeUploadRequest: { owner } }),
      },
      "LinkedIn document init",
    );

    const uploadUrl = init.value?.uploadUrl;
    const docUrn = init.value?.document;
    if (!uploadUrl || !docUrn) {
      throw socialError("PROVIDER_DOWN", "LinkedIn did not return document upload details.");
    }

    const putRes = await send(cfg.fetch, uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: bytes,
    });
    if (!putRes.ok) throw errorForStatus(putRes.status, "LinkedIn document upload");
    return docUrn;
  }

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
