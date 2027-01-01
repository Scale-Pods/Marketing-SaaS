import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { requireMfaOrRedirect } from "@/lib/mfa";
import { ACTIVE_ORG_COOKIE } from "@/lib/api/with-org";
import { SetupSteps } from "./SetupSteps";
import { WorkspaceCreationCard } from "./WorkspaceCreationCard";
import type { OrgRole } from "@growth-os/db";
import { reportExtras } from "@growth-os/shared";
import { loadAiOptions } from "@/lib/api/ai-options";

interface Membership {
  role: OrgRole;
  organization: { id: string; name: string; onboarding_state: unknown } | null;
}

/**
 * Three cases: no workspace yet, or "New Workspace" was pressed (?new=1) — create one. A workspace that has not been
 * set up, seen by an owner or admin — the three setup steps, from the website to the first report. Anything else belongs on the Dashboard.
 */
export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data, error } = await supabase
    .from("memberships")
    .select("role, organization:organizations(id, name, onboarding_state)")
    .eq("user_id", user.id)
    .eq("status", "active");
  if (error) throw new Error(`Could not load your workspaces: ${error.message}`);
  // A locked workspace is hidden from everyone but its owner.
  const memberships = ((data ?? []) as unknown as Membership[]).filter((m) => m.organization);

  if (memberships.length === 0) {
    const { data: locked } = await supabase.rpc("has_locked_workspace");
    if (locked) redirect("/workspace-unavailable");
    // A client has no workspace of their own unless they ask for one (?new=1).
    if ((await searchParams).new !== "1") {
      const { data: client } = await supabase.rpc("is_client");
      if (client) redirect("/client");
    }
  }
  if (memberships.length === 0 || (await searchParams).new === "1") {
    return <WorkspaceCreationCard userEmail={user.email ?? ""} hasWorkspace={memberships.length > 0} />;
  }

  const preferred = (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  const active = memberships.find((m) => m.organization!.id === preferred) ?? memberships[0]!;
  const org = active.organization!;
  await requireMfaOrRedirect(supabase, active.role);

  const completed = (org.onboarding_state as { completed?: boolean } | null)?.completed === true;
  if (completed || (active.role !== "owner" && active.role !== "admin")) redirect("/dashboard");

  const { data: brand } = await supabase.from("brands").select("id, name").eq("org_id", org.id).order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (!brand) redirect("/clients");
  const { data: profile } = await supabase.from("brand_profiles").select("website_url, description, products_services, target_audience, social_urls").eq("brand_id", brand.id).maybeSingle();

  const [ai] = await loadAiOptions(supabase, "report", [reportExtras((profile?.social_urls ?? {}) as Record<string, string>)]);

  return (
    <SetupSteps
      workspaceName={org.name}
      brandId={brand.id}
      ai={ai!}
      initial={{ name: brand.name, website: profile?.website_url ?? "", about: profile?.description ?? "", sells: profile?.products_services ?? "", buyers: profile?.target_audience ?? "" }}
    />
  );
}
