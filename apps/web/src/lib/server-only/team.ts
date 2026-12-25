import "server-only";
import type { getAppContext } from "@/lib/app-context";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import type { AccessLevelName } from "@growth-os/shared";
import type { TeamMember } from "@/components/team/types";

type Context = Awaited<ReturnType<typeof getAppContext>>;

/** The people of this workspace, as much as the viewer may see. A failed read is an error, never an empty team. */
export async function loadTeam(ctx: Context): Promise<TeamMember[]> {
  const { supabase, org, user } = ctx;
  const manager = ctx.role === "owner" || ctx.role === "admin";
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();

  const [members, access, ledger] = await Promise.all([
    supabase.from("memberships").select("user_id, role, status, monthly_credit_cap, last_active_at, created_at").eq("org_id", org.id).order("created_at", { ascending: true }),
    supabase.from("feature_access").select("user_id, feature, level").eq("org_id", org.id),
    manager
      ? supabase.from("credit_ledger").select("user_id, amount").eq("org_id", org.id).in("kind", ["reserve", "adjust", "release"]).gte("created_at", monthStart).limit(10000)
      : null,
  ]);
  const failed = members.error ?? access.error ?? ledger?.error;
  if (failed) throw new Error(`Could not load the team: ${failed.message}`);

  const rows = members.data ?? [];
  const ids = rows.map((m) => m.user_id);
  const profiles = ids.length ? await supabase.from("profiles").select("id, full_name, email").in("id", ids) : { data: [], error: null };
  if (profiles.error) throw new Error(`Could not load the team: ${profiles.error.message}`);
  const byId = new Map((profiles.data ?? []).map((p) => [p.id, p]));

  // A suspended member's profile is hidden by row-level security (profiles are shared between ACTIVE members), but an
  // owner or admin needs to recognise them. Only those ids, from this workspace's own list, and only for them.
  if (ctx.realRole === "owner" || ctx.realRole === "admin") {
    const hidden = rows.filter((m) => m.status !== "active" && !byId.has(m.user_id)).map((m) => m.user_id);
    if (hidden.length) {
      const { data } = await createAdminClient().from("profiles").select("id, full_name, email").in("id", hidden);
      for (const p of data ?? []) byId.set(p.id, p);
    }
  }

  const spent = new Map<string, number>();
  for (const l of ledger?.data ?? []) if (l.user_id) spent.set(l.user_id, (spent.get(l.user_id) ?? 0) - l.amount);
  const levels = new Map<string, Record<string, AccessLevelName>>();
  for (const a of access.data ?? []) {
    const mine = levels.get(a.user_id) ?? {};
    mine[a.feature] = a.level as AccessLevelName;
    levels.set(a.user_id, mine);
  }

  return rows.map((m) => ({
    userId: m.user_id,
    role: m.role,
    status: m.status,
    name: byId.get(m.user_id)?.full_name ?? "",
    email: byId.get(m.user_id)?.email ?? "",
    isYou: m.user_id === user.id,
    lastActiveAt: manager ? m.last_active_at : null,
    creditCap: m.monthly_credit_cap,
    spentThisMonth: Math.max(0, spent.get(m.user_id) ?? 0),
    levels: levels.get(m.user_id) ?? {},
  }));
}
