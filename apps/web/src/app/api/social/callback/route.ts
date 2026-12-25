import { NextResponse, type NextRequest } from "next/server";
import { appBaseUrl, createLogger, redirectBase } from "@growth-os/shared";
import { SOCIAL_PLATFORMS, SocialError, type SocialPlatform } from "@growth-os/social";
import { supabaseCredentialStore } from "@growth-os/db";
import { hashConnectState } from "@growth-os/shared/src/connect-state";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { socialProvider } from "@/lib/server-only/social";
import { mfaStatusFor } from "@/lib/mfa";
import { audit } from "@/lib/api/audit";

const log = createLogger({ service: "web", route: "social-callback" });

/** Where the customer goes after the platform login. Always the configured app address: behind a tunnel or proxy the request's own address is not the public one. */
function appUrl(req: NextRequest, path: string) {
  return new URL(path, redirectBase(process.env.NEXT_PUBLIC_APP_URL, new URL(req.url).origin));
}

function back(req: NextRequest, query: string) {
  return NextResponse.redirect(appUrl(req, `/settings/channels?${query}`));
}

/**
 * Step 2 of connecting a channel: the provider sends the customer back here.
 * We trust nothing in the URL except the state, which must be: ours, unused, unexpired, and tied to the
 * signed-in user who started it. The workspace and brand come from the stored state, never from the request.
 */
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(appUrl(req, "/login"));

  const url = new URL(req.url);
  const state = url.searchParams.get("state");
  if (!state || state.length > 200) return back(req, "error=invalid_state");
  const platformError = url.searchParams.get("error");

  const admin = createAdminClient();
  const { data: rows, error: stateErr } = await admin.rpc("consume_connect_state", { p_hash: hashConnectState(state) });
  if (stateErr) {
    log.error("could not consume connect state", { error: stateErr.message });
    return back(req, "error=server");
  }
  const row = rows?.[0];
  if (!row) return back(req, "error=expired");
  if (row.user_id !== user.id) {
    log.warn("connect state used by a different user", { user_id: user.id, org_id: row.org_id });
    return back(req, "error=invalid_state");
  }

  // The platform comes from the state we stored when the connection started, never from the URL.
  const platform = SOCIAL_PLATFORMS.find((p) => p === row.platform);
  if (!platform) return back(req, "error=invalid_state");

  // The customer pressed Cancel (or the platform refused): surface distinct error codes.
  if (platformError) {
    const safeCode = /^[a-z0-9_]{1,40}$/i.test(platformError) ? platformError : "cancelled";
    return back(req, `error=${encodeURIComponent(safeCode)}`);
  }

  // Re-check at the moment of return: still an owner/admin of that workspace, and two-factor done.
  const { data: role } = await supabase.rpc("my_role", { p_org: row.org_id });
  if (role !== "owner" && role !== "admin") return back(req, "error=forbidden");
  if ((await mfaStatusFor(supabase, role)) !== "ok") return back(req, "error=mfa");

  const params: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    if (k !== "state" && v.length <= 500) params[k] = v;
  });

  // Must be exactly what was sent at the start, so the token exchange accepts it.
  let redirectUri: string;
  try {
    redirectUri = `${appBaseUrl(process.env.NEXT_PUBLIC_APP_URL)}/api/social/callback`;
  } catch {
    redirectUri = `${url.origin}/api/social/callback`;
  }
  let accounts;
  try {
    accounts = await socialProvider().accountsFromCallback({
      params,
      brandId: row.brand_id,
      platform: platform as SocialPlatform,
      redirectUri,
      codeVerifier: (row as { code_verifier?: string | null }).code_verifier ?? undefined,
    });
  } catch (e) {
    // SocialError text is fixed wording; `detail` is the platform's answer with addresses, secrets and tokens removed.
    log.error("provider callback failed", { org_id: row.org_id, platform, error: e instanceof Error ? e.message : String(e), detail: e instanceof SocialError ? e.detail : undefined });
    return back(req, e instanceof SocialError && e.code === "PLATFORM_REJECTED" ? "error=platform_rejected" : "error=connect_failed");
  }

  const providerName = socialProvider().name;
  // Facebook and Instagram: the login covers several Pages or accounts, so the customer picks one. The Meta login token is held
  // encrypted for 10 minutes while they do (created together with its row, so nothing is left over if it fails).
  if (
    accounts.length === 1 &&
    accounts[0]?.providerAccountId === "__pending__" &&
    (platform === "facebook" || platform === "instagram") &&
    accounts[0].credentials?.accessToken
  ) {
    const { data: pendingId, error: pendErr } = await admin.rpc("meta_pending_create", {
      p_org: row.org_id,
      p_user: user.id,
      p_brand: row.brand_id,
      p_platform: platform,
      p_token: accounts[0].credentials.accessToken,
    });
    if (pendErr || !pendingId) {
      log.error("could not create pending meta selection", { org_id: row.org_id, error: pendErr?.message });
      return back(req, "error=server");
    }
    const mode = platform === "instagram" ? "select_account" : "select_page";
    return back(req, `connect=${mode}&platform=${platform}&pending=${encodeURIComponent(pendingId)}`);
  }

  let saved = 0;
  // An account already connected under another brand stays there (its post history belongs to that brand): say so.
  let otherBrandId: string | null = null;
  for (const a of accounts) {
    // Update first: reconnecting an existing account must not count against the plan limit again.
    const { data: existing, error: selErr } = await admin
      .from("social_accounts")
      .select("id, brand_id")
      .eq("org_id", row.org_id)
      .eq("provider", providerName)
      .eq("provider_account_id", a.providerAccountId)
      .maybeSingle();
    if (selErr) {
      log.error("could not look up account", { org_id: row.org_id, error: selErr.message });
      return back(req, "error=server");
    }
    const fields = { display_name: a.displayName.slice(0, 200), avatar_url: a.avatarUrl, status: "active" as const, last_checked_at: null, connected_by: user.id };
    const { data: written, error } = existing
      ? await admin.from("social_accounts").update(fields).eq("id", existing.id).eq("org_id", row.org_id).select("id").single()
      : await admin
          .from("social_accounts")
          .insert({
            org_id: row.org_id,
            brand_id: row.brand_id,
            provider: providerName,
            provider_account_id: a.providerAccountId,
            platform: a.platform,
            ...fields,
          })
          .select("id")
          .single();
    if (error || !written) {
      // The plan-limit trigger raises a readable message; anything else is a server problem.
      const limit = Boolean(error?.message.includes("Plan limit"));
      log.warn("could not save account", { org_id: row.org_id, limit });
      return back(req, limit ? "error=plan_limit" : "error=server");
    }

    // Direct providers hand us the login: keep it encrypted. An account without its login cannot post, so on
    // failure a new account is removed again and an existing one is flagged for reconnect (never left "active").
    if (a.credentials) {
      try {
        await supabaseCredentialStore(admin).save(written.id, a.credentials, { replace: true });
      } catch (e) {
        log.error("could not store channel login", { org_id: row.org_id, error: e instanceof Error ? e.message : String(e) });
        if (existing) await admin.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", existing.id).eq("org_id", row.org_id);
        else await admin.from("social_accounts").delete().eq("id", written.id).eq("org_id", row.org_id);
        return back(req, "error=server");
      }
    }
    saved++;
    if (existing && existing.brand_id !== row.brand_id) otherBrandId = existing.brand_id;
    await audit({ userId: user.id, orgId: row.org_id }, existing ? "channel.reconnected" : "channel.connected", { type: "social_account", id: a.providerAccountId }, { platform: a.platform });
  }
  return back(req, `connected=${saved}${otherBrandId ? `&other_brand=${encodeURIComponent(otherBrandId)}` : ""}`);
}
