import { socialError } from "../errors";
import type { PostMetrics, ProviderComment } from "../types";
import { errorForStatus, expiryFrom, form, scopesOf, send, sendJson } from "./http";
import type { FetchLike, PlatformAdapter, TokenSet } from "./types";

const SCOPES = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
const PRIVACY = new Set(["public", "unlisted", "private"]);

export interface YouTubeConfig {
  clientId: string;
  clientSecret: string;
  fetch: FetchLike;
  now: () => Date;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

interface Channel {
  id?: string;
  snippet?: { title?: string; thumbnails?: { default?: { url?: string } } };
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Google's quota and upload-limit refusals look like "forbidden" but retrying today cannot help. */
async function uploadError(res: Response) {
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: { errors?: { reason?: string }[] } } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? "";
    if (reason === "quotaExceeded" || reason === "uploadLimitExceeded" || reason === "dailyLimitExceeded") {
      return socialError("PLATFORM_REJECTED", "YouTube's upload limit for today has been reached. Try again tomorrow.");
    }
  }
  return errorForStatus(res.status, "YouTube upload");
}

/**
 * YouTube channel, through Google's OAuth and the YouTube Data API.
 * Uploads one video per post. The first line of the caption is the title (100 characters max) and the whole caption
 * the description, unless `options.description` gives one; `options.privacyStatus` (public | unlisted | private) and
 * `options.madeForKids` are honoured.
 * Note: a Google project that has not passed YouTube's API audit can only upload private videos.
 */
/** YouTube refuses angle brackets in a title or description, and more than 5,000 bytes of description. */
const plain = (text: string) => text.replace(/[<>]/g, "");
const withinBytes = (text: string, max: number) => new TextDecoder().decode(new TextEncoder().encode(text).slice(0, max)).replace(/\uFFFD+$/, "");

export function youtubeAdapter(cfg: YouTubeConfig): PlatformAdapter {
  function toTokens(d: TokenResponse): TokenSet {
    if (!d.access_token) throw socialError("PROVIDER_DOWN");
    return { accessToken: d.access_token, refreshToken: d.refresh_token ?? null, expiresAt: expiryFrom(d.expires_in, cfg.now), scopes: scopesOf(d.scope) };
  }
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  return {
    platform: "youtube",

    connectUrl({ state, redirectUri }) {
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", cfg.clientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("state", state);
      u.searchParams.set("access_type", "offline");
      u.searchParams.set("prompt", "consent");
      u.searchParams.set("include_granted_scopes", "false");
      u.searchParams.set("scope", SCOPES);
      return u.toString();
    },

    async connect({ code, redirectUri }) {
      const t = await sendJson<TokenResponse>(
        cfg.fetch,
        "https://oauth2.googleapis.com/token",
        form({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret }),
        "Google sign-in",
      );
      const tokens = toTokens(t);
      const list = await sendJson<{ items?: Channel[] }>(
        cfg.fetch,
        "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
        { headers: bearer(tokens.accessToken) },
        "YouTube channel lookup",
      );
      const channel = list.items?.[0];
      if (!channel?.id) throw socialError("PLATFORM_REJECTED", "No YouTube channel was found on that Google account. Create a channel first, then connect again.");
      return {
        account: { providerAccountId: channel.id, platform: "youtube", displayName: channel.snippet?.title ?? "YouTube channel", avatarUrl: channel.snippet?.thumbnails?.default?.url ?? null },
        tokens,
      };
    },

    async refresh(refreshToken) {
      const res = await send(cfg.fetch, "https://oauth2.googleapis.com/token", form({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret }));
      if (res.status === 400 || res.status === 401) throw socialError("AUTH_EXPIRED"); // invalid_grant: access was revoked
      if (!res.ok) throw errorForStatus(res.status, "Google token refresh");
      return toTokens((await res.json()) as TokenResponse);
    },

    async publish({ accessToken, req }) {
      const video = req.media.filter((m) => m.type === "video");
      if (video.length !== 1 || req.media.length !== 1) throw socialError("MEDIA_INVALID", "YouTube needs exactly one video.");

      const source = await send(cfg.fetch, video[0]!.url);
      if (!source.ok || !source.body) throw socialError("MEDIA_INVALID");
      const length = source.headers.get("content-length");
      const type = source.headers.get("content-type") ?? "video/mp4";

      const privacy = typeof req.options.privacyStatus === "string" && PRIVACY.has(req.options.privacyStatus) ? req.options.privacyStatus : "public";
      const metadata = {
        snippet: {
          title: plain(req.caption.split("\n")[0] ?? "").trim().slice(0, 100) || "Untitled",
          description: withinBytes(plain(typeof req.options.description === "string" ? req.options.description : req.caption), 5000),
          categoryId: "22",
        },
        status: { privacyStatus: privacy, selfDeclaredMadeForKids: req.options.madeForKids === true, ...(req.madeWithAi ? { containsSyntheticMedia: true } : {}) },
      };

      // Step 1: tell YouTube what is coming; it answers with a one-time upload address.
      const start = await send(cfg.fetch, "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        method: "POST",
        headers: { ...bearer(accessToken), "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, ...(length ? { "X-Upload-Content-Length": length } : {}) },
        body: JSON.stringify(metadata),
      });
      if (!start.ok) throw await uploadError(start);
      const uploadUrl = start.headers.get("location");
      if (!uploadUrl) throw socialError("PROVIDER_DOWN");

      // Step 2: stream the file across (never held whole in memory).
      const put = await send(cfg.fetch, uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": type, ...(length ? { "Content-Length": length } : {}) },
        body: source.body,
        // Required by Node's fetch when the body is a stream.
        duplex: "half",
      } as RequestInit);
      if (!put.ok) throw await uploadError(put);
      const done = (await put.json().catch(() => null)) as { id?: string } | null;
      if (!done?.id) throw socialError("UNKNOWN");
      return { providerPostId: done.id, url: `https://www.youtube.com/watch?v=${done.id}` };
    },

    async check({ accessToken }) {
      const res = await send(cfg.fetch, "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true", { headers: bearer(accessToken) });
      if (!res.ok) throw errorForStatus(res.status, "YouTube check");
      return "active";
    },

    async metrics({ accessToken, providerPostId }): Promise<PostMetrics | null> {
      const d = await sendJson<{ items?: { statistics?: Record<string, string> }[] }>(
        cfg.fetch,
        `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(providerPostId)}`,
        { headers: bearer(accessToken) },
        "YouTube numbers",
      );
      const s = d.items?.[0]?.statistics;
      if (!s) return null;
      return { impressions: null, reach: null, likes: num(s.likeCount), comments: num(s.commentCount), shares: null, saves: null, videoViews: num(s.viewCount), clicks: null };
    },

    async comments({ accessToken, providerAccountId, providerPostId }): Promise<ProviderComment[]> {
      const d = await sendJson<{ items?: { snippet?: { topLevelComment?: { id?: string; snippet?: { authorChannelId?: { value?: string }; authorDisplayName?: string; textOriginal?: string; publishedAt?: string } } } }[] }>(
        cfg.fetch,
        `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(providerPostId)}&maxResults=100&order=time&textFormat=plainText`,
        { headers: bearer(accessToken) },
        "YouTube comments",
      );
      const out: ProviderComment[] = [];
      for (const item of d.items ?? []) {
        const c = item.snippet?.topLevelComment;
        const s = c?.snippet;
        if (!c?.id || !s?.publishedAt) continue;
        out.push({
          commentId: c.id,
          commenterId: s.authorChannelId?.value ?? "",
          username: s.authorDisplayName ?? "",
          text: s.textOriginal ?? "",
          commentedAt: s.publishedAt,
          fromSelf: s.authorChannelId?.value === providerAccountId,
        });
      }
      return out;
    },

    async revoke({ accessToken, refreshToken }) {
      await send(cfg.fetch, "https://oauth2.googleapis.com/revoke", form({ token: refreshToken ?? accessToken }));
    },
  };
}
