import { socialError } from "../errors";
import type { MediaItem } from "../types";
import { errorForStatus, goLive, pause, send, sendJson } from "./http";
import type { FetchLike, PlatformAdapter, TokenSet } from "./types";

export interface XConfig {
  clientId: string;
  clientSecret: string;
  fetch: FetchLike;
  /** Waiting between processing checks; tests pass their own. */
  sleep?: (ms: number) => Promise<void>;
}

const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access", "media.write"];
const X_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
const X_TOKEN_URL = "https://api.x.com/2/oauth2/token";
const X_REVOKE_URL = "https://api.x.com/2/oauth2/revoke";
const X_ME_URL = "https://api.x.com/2/users/me";
const X_TWEETS_URL = "https://api.x.com/2/tweets";
const X_MEDIA_UPLOAD_URL = "https://api.x.com/2/media/upload";
const X_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const X_CHUNK_BYTES = 4 * 1024 * 1024;
/** A stuck post is picked up again after ten minutes, so give up well before that. */
const X_PROCESSING_MAX_MS = 4 * 60_000;

function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

function parseTokenSet(data: {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}): TokenSet {
  if (!data.access_token) throw socialError("PLATFORM_REJECTED", "X did not return an access token.");
  const expiresAt = typeof data.expires_in === "number" ? new Date(Date.now() + data.expires_in * 1000) : null;
  const scopes = data.scope ? data.scope.split(/\s+/).filter(Boolean) : [];
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt,
    scopes,
  };
}

/**
 * X (Twitter) OAuth 2.0 with PKCE adapter: connect, publish, refresh, revoke, health check.
 * Pictures go up in one request; video goes up in pieces and is processed by X before it can be posted
 * (https://docs.x.com/x-api/media/quickstart/media-upload-chunked).
 */
export function xAdapter(cfg: XConfig): PlatformAdapter {
  const sleep = cfg.sleep ?? pause;

  async function upload<T>(accessToken: string, url: string, init: RequestInit): Promise<T> {
    const headers = { Authorization: `Bearer ${accessToken}`, ...(init.headers as Record<string, string> | undefined) };
    const res = await send(cfg.fetch, url, { ...init, headers });
    if (!res.ok) throw errorForStatus(res.status, "X media upload");
    // an accepted piece of a video comes back with no body
    return (await res.json().catch(() => ({}))) as T;
  }

  async function uploadImage(accessToken: string, bytes: ArrayBuffer, type: string): Promise<string> {
    if (bytes.byteLength > X_IMAGE_MAX_BYTES) throw socialError("MEDIA_TOO_LARGE", "X takes pictures up to 5 MB. Use a smaller file.");
    const body = new FormData();
    body.append("media", new Blob([bytes], { type }));
    body.append("media_category", "tweet_image");
    const done = await upload<{ data?: { id?: string } }>(accessToken, X_MEDIA_UPLOAD_URL, { method: "POST", body });
    if (!done.data?.id) throw socialError("PROVIDER_DOWN", "X did not return a media ID.");
    return done.data.id;
  }

  async function uploadVideo(accessToken: string, bytes: ArrayBuffer, type: string): Promise<string> {
    const started = await upload<{ data?: { id?: string } }>(accessToken, `${X_MEDIA_UPLOAD_URL}/initialize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ media_type: type, total_bytes: bytes.byteLength, media_category: "tweet_video" }),
    });
    const id = started.data?.id;
    if (!id) throw socialError("PROVIDER_DOWN", "X did not return a media ID.");

    for (let part = 0; part * X_CHUNK_BYTES < bytes.byteLength; part++) {
      const body = new FormData();
      body.append("segment_index", String(part));
      body.append("media", new Blob([bytes.slice(part * X_CHUNK_BYTES, (part + 1) * X_CHUNK_BYTES)], { type }));
      await upload(accessToken, `${X_MEDIA_UPLOAD_URL}/${id}/append`, { method: "POST", body });
    }

    type Processing = { data?: { processing_info?: { state?: string; check_after_secs?: number } } };
    let info = (await upload<Processing>(accessToken, `${X_MEDIA_UPLOAD_URL}/${id}/finalize`, { method: "POST" })).data?.processing_info;
    let waited = 0;
    while (info && info.state !== "succeeded") {
      if (info.state === "failed") throw socialError("MEDIA_INVALID", "X could not process the video.");
      const ms = Math.min(30, Math.max(1, info.check_after_secs ?? 5)) * 1000;
      if (waited + ms > X_PROCESSING_MAX_MS) throw socialError("PROVIDER_DOWN", "X is still processing the video. We will try again shortly.");
      waited += ms;
      await sleep(ms);
      info = (await upload<Processing>(accessToken, `${X_MEDIA_UPLOAD_URL}?command=STATUS&media_id=${id}`, { method: "GET" })).data?.processing_info;
    }
    return id;
  }

  return {
    platform: "x",

    connectUrl({ state, redirectUri, codeChallenge }) {
      if (!codeChallenge) {
        throw socialError("PLATFORM_REJECTED", "PKCE code challenge is required for X.");
      }
      const params = new URLSearchParams({
        response_type: "code",
        client_id: cfg.clientId,
        redirect_uri: redirectUri,
        scope: X_SCOPES.join(" "),
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      return `${X_AUTHORIZE_URL}?${params.toString()}`;
    },

    async connect({ code, redirectUri, codeVerifier }) {
      if (!codeVerifier) {
        throw socialError("PLATFORM_REJECTED", "PKCE code verifier is missing.");
      }
      const tokenData = await sendJson<{
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
      }>(
        cfg.fetch,
        X_TOKEN_URL,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: basicAuth(cfg.clientId, cfg.clientSecret),
          },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            code_verifier: codeVerifier,
          }),
        },
        "X connect",
      );

      const tokens = parseTokenSet(tokenData);

      const meData = await sendJson<{ data?: { id?: string; username?: string; name?: string } }>(
        cfg.fetch,
        X_ME_URL,
        { headers: { Authorization: `Bearer ${tokens.accessToken}` } },
        "X profile",
      );
      const me = meData.data;
      if (!me?.id) {
        throw socialError("PLATFORM_REJECTED", "Could not read your X account profile.");
      }
      const displayName = me.username ? `@${me.username}` : me.name ?? me.id;

      return {
        account: {
          platform: "x",
          providerAccountId: me.id,
          displayName,
          avatarUrl: null,
        },
        tokens,
      };
    },

    async refresh(refreshToken) {
      const res = await send(cfg.fetch, X_TOKEN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: basicAuth(cfg.clientId, cfg.clientSecret),
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        error?: string;
      };

      if (!res.ok || !data.access_token) {
        if (res.status === 400 && data.error === "invalid_grant") {
          throw socialError("AUTH_EXPIRED");
        }
        if (res.status === 429) {
          throw socialError("RATE_LIMITED");
        }
        throw socialError("PROVIDER_DOWN", "X token refresh failed temporarily.");
      }
      return parseTokenSet(data);
    },

    async publish({ accessToken, req }) {
      const images = req.media.filter((m: MediaItem) => m.type === "image");
      const videos = req.media.filter((m: MediaItem) => m.type === "video");

      if (images.length + videos.length !== req.media.length) {
        throw socialError("MEDIA_INVALID", "X supports images and videos only.");
      }
      if (videos.length > 1 || images.length > 4 || (videos.length > 0 && images.length > 0)) {
        throw socialError("MEDIA_INVALID", "X supports up to 4 images or 1 video per post.");
      }
      if (!req.caption.trim() && req.media.length === 0) {
        throw socialError("MEDIA_INVALID", "X post cannot be empty.");
      }

      const mediaIds: string[] = [];
      for (const item of req.media) {
        const file = await send(cfg.fetch, item.url);
        if (!file.ok) throw socialError("MEDIA_INVALID", "Could not download media for X.");
        const type = file.headers.get("content-type") ?? (item.type === "video" ? "video/mp4" : "image/jpeg");
        const bytes = await file.arrayBuffer();
        mediaIds.push(item.type === "video" ? await uploadVideo(accessToken, bytes, type) : await uploadImage(accessToken, bytes, type));
      }

      const payload: Record<string, unknown> = {};
      if (req.caption.trim()) payload.text = req.caption;
      if (mediaIds.length > 0) payload.media = { media_ids: mediaIds };

      const res = await goLive(
        cfg.fetch,
        X_TWEETS_URL,
        { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) },
        "X post",
      );
      const postId = ((await res.json().catch(() => ({}))) as { data?: { id?: string } }).data?.id;
      if (!postId) throw socialError("UNKNOWN");
      return { providerPostId: postId, url: `https://x.com/i/web/status/${postId}` };
    },

    async check({ accessToken }) {
      const res = await send(cfg.fetch, X_ME_URL, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 401) throw socialError("AUTH_EXPIRED");
      if (res.status === 429) return "active";
      const data = (await res.json().catch(() => ({}))) as { data?: { id?: string } };
      if (!res.ok || !data.data?.id) {
        throw socialError("PROVIDER_DOWN", "Could not verify X connection.");
      }
      return "active";
    },

    async revoke({ accessToken, refreshToken }) {
      const token = refreshToken ?? accessToken;
      if (!token) return;
      await cfg.fetch(X_REVOKE_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: basicAuth(cfg.clientId, cfg.clientSecret),
        },
        body: new URLSearchParams({
          token,
          token_type_hint: refreshToken ? "refresh_token" : "access_token",
        }),
      }).catch(() => undefined);
    },
  };
}
