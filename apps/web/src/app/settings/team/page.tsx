import { getAppContext } from "@/lib/app-context";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { TeamClient, type MemberRow, type InviteRow } from "./TeamClient";
import { AccessMatrix } from "@/components/team/AccessMatrix";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const ctx = await getAppContext();
  const { supabase, org, user } = ctx;

  const { data: memberships } = await supabase
    .from("memberships")
    .select("user_id, role, status, created_at")
    .eq("org_id", org.id)
    .order("created_at", { ascending: true });

  const ids = (memberships ?? []).map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from("profiles").select("id, full_name, email").in("id", ids)
    : { data: [] };
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));

  // A suspended member's profile is hidden by RLS (profiles are shared between ACTIVE members), but an owner or admin
  // needs to recognise them to restore them. Look up only those ids, from this workspace's own membership list, and
  // only for people who can manage the team.
  if (ctx.realRole === "owner" || ctx.realRole === "admin") {
    const hidden = (memberships ?? []).filter((m) => m.status !== "active" && !byId.has(m.user_id)).map((m) => m.user_id);
    if (hidden.length) {
      const { data: extra } = await createAdminClient().from("profiles").select("id, full_name, email").in("id", hidden);
      for (const p of extra ?? []) byId.set(p.id, p);
    }
  }

  const members: MemberRow[] = (memberships ?? []).map((m) => ({
    userId: m.user_id,
    role: m.role,
    status: m.status,
    name: byId.get(m.user_id)?.full_name || "",
    email: byId.get(m.user_id)?.email || "",
    isYou: m.user_id === user.id,
  }));

  // Pending invitations are visible to owners/admins only (RLS); others get an empty list.
  const { data: inv } = await supabase
    .from("invitations")
    .select("id, email, role, expires_at, created_at")
    .eq("org_id", org.id)
    .is("accepted_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });
  const invites: InviteRow[] = (inv ?? []).map((i) => ({
    id: i.id,
    email: i.email,
    role: i.role,
    expiresAt: i.expires_at,
  }));

  const canManage = ctx.role === "owner" || ctx.role === "admin";

  // What each member really has (members of the org can read this) and each member's monthly credit cap.
  const { data: access } = await supabase.from("feature_access").select("user_id, feature, level").eq("org_id", org.id);
  const levels: Record<string, Record<string, string>> = {};
  for (const a of access ?? []) (levels[a.user_id] ??= {})[a.feature] = a.level;
  const { data: capRows } = await supabase.from("memberships").select("user_id, monthly_credit_cap").eq("org_id", org.id);
  const initialCaps: Record<string, number> = {};
  for (const c of capRows ?? []) if (c.monthly_credit_cap !== null) initialCaps[c.user_id] = c.monthly_credit_cap;

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Team &"
        serifWord="access"
        subtitle="Invite teammates and control what each person can do in this workspace."
      />
      <TeamClient members={members} invites={invites} canManage={canManage} isOwner={ctx.role === "owner"} />
      <AccessMatrix members={members} features={ctx.features} canManage={canManage} levels={levels} initialCaps={initialCaps} />
    </AppShell>
  );
}
