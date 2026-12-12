import type { SocialProvider } from "./types.ts";

const SCOPES = "openid profile w_member_social";

export const linkedin: SocialProvider = {
  platform: "linkedin",

  getConnectUrl({ state, redirectUri }) {
    const u = new URL("https://www.linkedin.com/oauth/v2/authorization");
    u.searchParams.set("response_type", "code");
    u.searchParams.set("client_id", Deno.env.get("LINKEDIN_CLIENT_ID")!);
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("scope", SCOPES);
    return u.toString();
  },

  async exchangeCode({ code, redirectUri }) {
    const res = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: Deno.env.get("LINKEDIN_CLIENT_ID")!,
        client_secret: Deno.env.get("LINKEDIN_CLIENT_SECRET")!,
      }),
    });
    if (!res.ok) throw new Error(`LinkedIn token exchange failed: ${res.status}`);
    const d = await res.json();
    return {
      accessToken: d.access_token,
      refreshToken: d.refresh_token, // may be missing, see note below
      expiresIn: d.expires_in,
      scope: d.scope,
    };
  },

  async getAccountInfo(accessToken) {
    const res = await fetch("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error(`LinkedIn userinfo failed: ${res.status}`);
    const d = await res.json();
    return { accountId: d.sub, accountName: d.name ?? "LinkedIn member" };
  },
};