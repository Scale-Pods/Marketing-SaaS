import { socialError } from "../errors";
import type { MediaItem, PublishRequest } from "../types";
import { errorForStatus, send, sendJson } from "./http";
import type { FetchLike, PlatformAdapter, TokenSet } from "./types";

export interface XConfig {
  clientId: string;
  clientSecret: string;
  fetch: FetchLike;
}

const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access", "media.write"];
const X_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
const X_TOKEN_URL = "https://api.x.com/2/oauth2/token";
const X_REVOKE_URL = "https://api.x.com/2/oauth2/revoke";
const X_ME_URL = "https://api.x.com/2/users/me";
const X_TWEETS_URL = "https://api.x.com/2/tweets";
const X_MEDIA_UPLOAD_URL = "https://api.x.com/2/media/upload";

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
 * X (Twitter) OAuth 2.0 with PKCE adapter (connect, refresh, revoke, health check).
 * Publishing is not enabled yet.
 */
export function xAdapter(cfg: XConfig): PlatformAdapter {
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

    async publish({ accessToken, req }: { accessToken: string; providerAccountId: string; req: PublishRequest }) {
      const images = req.media.filter((m: MediaItem) => m.type === "image");
      const videos = req.media.filter((m: MediaItem) => m.type === "video");
      const other = req.media.filter((m: MediaItem) => m.type !== "image" && m.type !== "video");

      if (other.length > 0) {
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
        const mediaRes = await send(cfg.fetch, item.url);
        if (!mediaRes.ok) throw socialError("MEDIA_INVALID", "Could not download media for X.");
        const contentType = mediaRes.headers.get("content-type") ?? (item.type === "video" ? "video/mp4" : "image/jpeg");
        const bytes = await mediaRes.arrayBuffer();
        const form = new FormData();
        form.append("media", new Blob([bytes], { type: contentType }));
        form.append("media_category", item.type === "video" ? "tweet_video" : "tweet_image");

        const upRes = await send(cfg.fetch, X_MEDIA_UPLOAD_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          body: form,
        });
        if (!upRes.ok) throw errorForStatus(upRes.status, "X media upload");
        const upData = (await upRes.json().catch(() => ({}))) as { data?: { id?: string }; media_id_string?: string };
        const mediaId = upData.data?.id ?? upData.media_id_string;
        if (!mediaId) throw socialError("PROVIDER_DOWN", "X did not return a media ID.");
        mediaIds.push(mediaId);
      }

      const payload: Record<string, unknown> = {};
      if (req.caption.trim()) payload.text = req.caption;
      if (mediaIds.length > 0) payload.media = { media_ids: mediaIds };

      const tweet = await sendJson<{ data?: { id?: string } }>(
        cfg.fetch,
        X_TWEETS_URL,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
        "X post",
      );

      const postId = tweet.data?.id;
      if (!postId) throw socialError("UNKNOWN");
      return {
        providerPostId: postId,
        url: `https://x.com/i/web/status/${postId}`,
      };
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
