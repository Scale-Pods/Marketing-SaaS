import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createLogger } from "@growth-os/shared";
import { createClient } from "@/lib/supabase/server";
import { currentSeat } from "@/lib/server-only/seat";
import { ACTIVE_ORG_COOKIE } from "@/lib/api/with-org";
import { mfaStatusFor } from "@/lib/mfa";
import { VIEW_AS_COOKIE } from "@/lib/view-as";
import { loadViewAs } from "@/lib/server-only/view-as";
import type { Brand, Organization, OrgRole, Profile } from "@growth-os/db";

/** Everything the app shell needs for a signed-in page, loaded with the user's session (RLS applies). */
export const getAppContext = cache(loadAppContext);

async function loadAppContext() {
  const supabase = await createClient();
  const cookieStore = await cookies();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: profile }, { data: raw }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase
      .from("memberships")
      .select("role, last_active_at, organization:organizations(id, name, slug, plan_id, status, suspended_reason, deletion_scheduled_for, deletion_started_at, trial_ends_at, created_by, created_at, updated_at, onboarding_state)")
      .eq("user_id", user.id)
      .eq("status", "active"),
  ]);

  const memberships = ((raw ?? []) as unknown as { role: OrgRole; last_active_at: string | null; organization: Organization | null }[]).filter(
    (m) => m.organization,
  );
  if (memberships.length === 0) {
    // A teammate of a locked workspace sees no membership at all. Say it is locked, instead of sending them off to
    // create a new workspace.
    const { data: locked } = await supabase.rpc("has_locked_workspace");
    if (locked) redirect("/workspace-unavailable");
    const { data: client, error: clientError } = await supabase.rpc("is_client");
    if (clientError) throw new Error(`Could not check your access: ${clientError.message}`);
    redirect(client ? "/client" : "/onboarding");
  }

  const seat = currentSeat();
  const preferred = seat?.orgId ?? cookieStore.get(ACTIVE_ORG_COOKIE)?.value;
  const active = memberships.find((m) => m.organization!.id === preferred) ?? (seat ? undefined : memberships[0]!);
  // An AI app was connected to one workspace. It never falls back to another one.
  if (!active) redirect("/workspace-unavailable");
  const org = active.organization!;

  // "Last active" on the Team screen. The database also limits it to once in 15 minutes.
  if (!active.last_active_at || Date.now() - Date.parse(active.last_active_at) > 15 * 60_000) {
    const { error } = await supabase.rpc("touch_membership", { p_org: org.id });
    if (error) createLogger({ org_id: org.id, user_id: user.id }).warn("could not mark last active", { error: error.message });
  }

  // Owners and admins must complete two-factor authentication before seeing the app.
  if ((await mfaStatusFor(supabase, active.role)) !== "ok") redirect("/security/mfa");

  const [{ data: brandsData }, { data: features }] = await Promise.all([
    supabase.from("brands").select("*").eq("org_id", org.id).order("created_at", { ascending: true }),
    supabase.rpc("my_feature_levels", { p_org: org.id }),
  ]);
  const brands = (brandsData ?? []) as Brand[];
  const brandCookie = seat?.brandId ?? cookieStore.get("active_brand_id")?.value;
  const brand = brands.find((b) => b.id === brandCookie) ?? brands[0] ?? null;

  // An owner can preview the app as a teammate. It changes only what is shown (role and feature levels for the
  // sidebar and screens); every database call still uses the owner's own session.
  const viewAs = await loadViewAs(supabase, org.id, active.role, user.id, cookieStore.get(VIEW_AS_COOKIE)?.value);

  const levelName = ["none", "view", "edit", "full"];
  return {
    supabase,
    user,
    profile: profile as Profile | null,
    org,
    role: viewAs?.role ?? active.role,
    realRole: active.role,
    viewAs,
    organizations: memberships.map((m) => ({ organization: m.organization!, role: m.role })),
    brands,
    brand,
    features: viewAs?.features ?? (features ?? []).map((f) => ({ feature: f.feature, level: levelName[f.level] ?? "none" })),
  };
}
