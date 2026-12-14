import {
  ProviderOAuthError,
  RefreshRejectedError,
  type SocialProvider,
} from "./types.ts";

const SCOPES =
  "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";

function requireEnv(name: string): string {
  const val = Deno.env.get(name)?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

export const youtube: SocialProvider = {
  platform: "youtube",

  getConnectUrl({ state, redirectUri }) {
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.searchParams.set("response_type", "code");
    u.searchParams.set("client_id", requireEnv("GOOGLE_CLIENT_ID"));
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("access_type", "offline");
    u.searchParams.set("prompt", "consent");
    u.searchParams.set("include_granted_scopes", "false");
    u.searchParams.set("scope", SCOPES);
    return u.toString();
  },

  async exchangeCode({ code, redirectUri }) {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: requireEnv("GOOGLE_CLIENT_ID"),
        client_secret: requireEnv("GOOGLE_CLIENT_SECRET"),
      }),
    });
    if (!res.ok) {
      throw new Error(`Google token exchange failed: ${res.status}`);
    }
    const d = await res.json();
    return {
      accessToken: d.access_token,
      refreshToken: d.refresh_token,
      expiresIn: d.expires_in,
      scope: d.scope,
    };
  },

  async getAccountInfo(accessToken) {
    const res = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (!res.ok) {
      throw new Error(`YouTube channel lookup failed: ${res.status}`);
    }
    const d = await res.json();
    const channel = Array.isArray(d.items) ? d.items[0] : undefined;
    if (!channel?.id) {
      throw new ProviderOAuthError(
        "no_channel",
        "No YouTube channel found for this Google account",
      );
    }
    return {
      accountId: channel.id,
      accountName: channel.snippet?.title ?? "YouTube channel",
    };
  },

  async refreshToken(refreshToken) {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: requireEnv("GOOGLE_CLIENT_ID"),
        client_secret: requireEnv("GOOGLE_CLIENT_SECRET"),
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      if (errBody.error === "invalid_grant" || errBody.error === "invalid_token") {
        throw new RefreshRejectedError(
          `Google refresh token rejected: ${errBody.error}`,
        );
      }
      throw new Error(
        `Google token refresh failed: ${res.status}${errBody.error ? ` (${errBody.error})` : ""}`,
      );
    }
    const d = await res.json();
    return {
      accessToken: d.access_token,
      refreshToken: d.refresh_token,
      expiresIn: d.expires_in,
      scope: d.scope,
    };
  },

  async revokeToken(token) {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
    if (!res.ok && res.status !== 400) {
      throw new Error(`Google token revoke failed: ${res.status}`);
    }
  },
};
