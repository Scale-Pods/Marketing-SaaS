import "server-only";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_ORG_COOKIE } from "@/lib/api/with-org";
import { VIEW_AS_COOKIE, isUserId } from "@/lib/view-as";
import type { OrgRole } from "@growth-os/db";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export interface ViewAs {
  userId: string;
  name: string;
  role: OrgRole;
  features: { feature: string; level: string }[];
}

const FEATURES = [
  "brand", "intelligence", "competitors", "trends", "trend_alerts", "strategy", "content_factory",
  "studio", "carousel_studio", "video_studio", "review", "board", "calendar", "publishing", "blog",
  "analytics", "leads", "team",
];

// Same defaults the database uses when a person has no explicit level (private.feature_level).
const ROLE_DEFAULT: Record<string, string> = { owner: "full", admin: "full", editor: "edit", reviewer: "view", viewer: "view" };

/**
 * What the app would show a teammate, for an owner who wants to check their setup. Only an owner can preview, only a
 * different active member of the same workspace, and it only changes what the owner SEES: every read and write still
 * runs with the owner's own access (RLS, plan limits and permissions are untouched).
 */
export async function loadViewAs(
  supabase: Supabase,
  orgId: string,
  realRole: OrgRole,
  myId: string,
  cookieValue: string | undefined,
): Promise<ViewAs | null> {
  if (realRole !== "owner" || !isUserId(cookieValue) || cookieValue === myId) return null;
  const { data: member } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", cookieValue)
    .eq("status", "active")
    .maybeSingle();
  if (!member) return null;
  const [{ data: rows }, { data: person }] = await Promise.all([
    supabase.from("feature_access").select("feature, level").eq("org_id", orgId).eq("user_id", cookieValue),
    supabase.from("profiles").select("full_name, email").eq("id", cookieValue).maybeSingle(),
  ]);
  const explicit = new Map((rows ?? []).map((r) => [r.feature, r.level as string]));
  const fallback = ROLE_DEFAULT[member.role] ?? "none";
  return {
    userId: cookieValue,
    name: person?.full_name?.trim() || person?.email || "Teammate",
    role: member.role as OrgRole,
    features: FEATURES.map((feature) => ({ feature, level: explicit.get(feature) ?? fallback })),
  };
}

/** For the banner: the current preview, or null. Cheap when no preview cookie is set. */
export async function getActiveViewAs(): Promise<ViewAs | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(VIEW_AS_COOKIE)?.value;
  if (!raw) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: mine } = await supabase.from("memberships").select("org_id, role").eq("user_id", user.id).eq("status", "active");
  const preferred = cookieStore.get(ACTIVE_ORG_COOKIE)?.value;
  const active = (mine ?? []).find((m) => m.org_id === preferred) ?? (mine ?? [])[0];
  if (!active) return null;
  return loadViewAs(supabase, active.org_id, active.role as OrgRole, user.id, raw);
}
