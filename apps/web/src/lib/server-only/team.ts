import "server-only";
import type { getAppContext } from "@/lib/app-context";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import type { AccessLevelName } from "@growth-os/shared";
import type { ApprovalStep, CustomRole, TeamGroup, TeamMember } from "@/components/team/types";

type Context = Awaited<ReturnType<typeof getAppContext>>;

/** The people of this workspace, as much as the viewer may see. A failed read is an error, never an empty team. */
export async function loadTeam(ctx: Context): Promise<TeamMember[]> {
  const { supabase, org, user } = ctx;
  const manager = ctx.role === "owner" || ctx.role === "admin";
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();

  const [members, access, ledger] = await Promise.all([
    supabase.from("memberships").select("user_id, role, custom_role_id, status, monthly_credit_cap, last_active_at, created_at").eq("org_id", org.id).order("created_at", { ascending: true }),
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
    customRoleId: m.custom_role_id,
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

/** The workspace's own roles, by name. */
export async function loadCustomRoles(ctx: Context): Promise<CustomRole[]> {
  const { data, error } = await ctx.supabase.from("custom_roles").select("id, name, description, levels").eq("org_id", ctx.org.id).order("name");
  if (error) throw new Error(`Could not load the roles: ${error.message}`);
  return (data ?? []).map((r) => ({ id: r.id, name: r.name, description: r.description, levels: r.levels as CustomRole["levels"] }));
}

/** The workspace's teams and who is in each. */
export async function loadTeamGroups(ctx: Context): Promise<TeamGroup[]> {
  const [teams, members] = await Promise.all([
    ctx.supabase.from("teams").select("id, name, description").eq("org_id", ctx.org.id).order("name"),
    ctx.supabase.from("team_members").select("team_id, user_id").eq("org_id", ctx.org.id),
  ]);
  const failed = teams.error ?? members.error;
  if (failed) throw new Error(`Could not load the teams: ${failed.message}`);
  return (teams.data ?? []).map((t) => ({ id: t.id, name: t.name, description: t.description, memberIds: (members.data ?? []).filter((m) => m.team_id === t.id).map((m) => m.user_id) }));
}

/** Does the workspace's plan include custom roles? */
export async function customRolesOn(ctx: Context): Promise<boolean> {
  const { data, error } = await ctx.supabase.from("plan_limits").select("value").eq("plan_id", ctx.org.plan_id).eq("key", "custom_roles").maybeSingle();
  if (error) throw new Error(`Could not read your plan: ${error.message}`);
  return (data?.value ?? 0) !== 0;
}

/** The approval steps in order, each as the choice it was saved with. */
export async function loadApprovalSteps(ctx: Context): Promise<ApprovalStep[]> {
  const { data, error } = await ctx.supabase.from("approval_steps").select("name, user_id, team_id, custom_role_id, role").eq("org_id", ctx.org.id).order("position");
  if (error) throw new Error(`Could not load the approval steps: ${error.message}`);
  return (data ?? []).map((s) => ({
    name: s.name,
    kind: s.user_id ? "user" : s.team_id ? "team" : s.custom_role_id ? "custom_role" : s.role ? "role" : "anyone",
    value: s.user_id ?? s.team_id ?? s.custom_role_id ?? s.role ?? null,
  }));
}

/** Does the workspace's plan ask for a second person (and so allow approval steps)? */
export async function approvalPlanOn(ctx: Context): Promise<boolean> {
  const { data, error } = await ctx.supabase.from("plan_limits").select("value").eq("plan_id", ctx.org.plan_id).eq("key", "maker_checker").maybeSingle();
  if (error) throw new Error(`Could not read your plan: ${error.message}`);
  return data?.value === 1;
}
