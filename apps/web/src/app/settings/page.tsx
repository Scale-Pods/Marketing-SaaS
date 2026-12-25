import Link from "next/link";
import { format } from "date-fns";
import { Activity, Bell, Building2, CreditCard, Database, Share2, ShieldCheck, Users } from "lucide-react";
import { getAppContext } from "@/lib/app-context";
import { postLabels } from "@/lib/server-only/post-labels";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { AccountPanel, AppearancePanel } from "@/components/settings/AccountPanel";
import { PausePanel, WorkspaceNamePanel } from "@/components/settings/WorkspacePanels";
import { AutomationsPanel, type SettingsAutomation } from "@/components/settings/AutomationsPanel";

export const dynamic = "force-dynamic";

const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", editor: "Editor", reviewer: "Reviewer", viewer: "Viewer" };

export default async function SettingsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const manager = ctx.role === "owner" || ctx.role === "admin";
  const seesLeads = ctx.features.find((f) => f.feature === "leads")?.level !== "none";

  const [flags, plan, balance, accounts, members, automations] = await Promise.all([
    supabase.from("organizations").select("ai_paused, publishing_paused").eq("id", org.id).single(),
    supabase.from("plans").select("name").eq("id", org.plan_id).maybeSingle(),
    manager ? supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle() : null,
    manager ? supabase.from("social_accounts").select("status").eq("org_id", org.id).neq("status", "disconnected") : null,
    manager ? supabase.from("memberships").select("user_id", { count: "exact", head: true }).eq("org_id", org.id).eq("status", "active") : null,
    seesLeads && brand
      ? supabase
          .from("comment_automations")
          .select("id, scheduled_post_id, post_url, post_caption, keywords, message, paused_reason")
          .eq("org_id", org.id)
          .eq("brand_id", brand.id)
          .eq("enabled", true)
          .order("created_at", { ascending: false })
      : null,
  ]);
  // A failed read shows the error page: a switch must never look "on" because it could not be read.
  const failed = flags.error ?? plan.error ?? balance?.error ?? accounts?.error ?? members?.error ?? automations?.error;
  if (failed) throw new Error(`Could not load settings: ${failed.message}`);

  const found = automations?.data ?? [];
  const labels = await postLabels(supabase, org.id, found.flatMap((a) => (a.scheduled_post_id ? [a.scheduled_post_id] : [])));
  const rules: SettingsAutomation[] = found.map((a) => ({
    id: a.id,
    label: (a.scheduled_post_id ? labels.get(a.scheduled_post_id) : a.post_caption?.split("\n")[0] || a.post_url) || "Post without text",
    keywords: a.keywords,
    message: a.message,
    external: !a.scheduled_post_id,
    pausedReason: a.paused_reason,
  }));

  const channels = accounts?.data ?? [];
  const broken = channels.filter((c) => c.status !== "active").length;
  const facts = [
    { label: "Plan", value: plan.data?.name ?? org.plan_id },
    ...(org.plan_id === "trial" && org.trial_ends_at ? [{ label: "Trial ends", value: format(new Date(org.trial_ends_at), "d MMM yyyy") }] : []),
    { label: "Credits left", value: String(balance?.data?.balance ?? 0) },
    { label: "People", value: String(members?.count ?? 0) },
    { label: "Created", value: format(new Date(org.created_at), "d MMM yyyy") },
  ];

  const more = [
    { href: "/settings/notifications", label: "Notifications", hint: "Which alerts you get, in the app and by email.", icon: Bell, show: true },
    { href: "/settings/team", label: "Team & access", hint: "Invite people and set what each can do.", icon: Users, show: manager },
    { href: "/settings/billing", label: "Credits & billing", hint: "Balance, usage, plans and invoices.", icon: CreditCard, show: manager },
    { href: "/settings/security", label: "Security & audit log", hint: "Sign-ins, role changes and other activity.", icon: ShieldCheck, show: manager },
    { href: "/settings/data", label: "Your data", hint: "Export everything, or delete the workspace.", icon: Database, show: manager },
    { href: "/settings/platform", label: "Platform status", hint: "Is everything working.", icon: Activity, show: manager },
  ].filter((m) => m.show);

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Your"
        serifWord="settings"
        subtitle={manager ? "Your account, this workspace, and what it is allowed to do." : "Your account and how the app looks."}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <AccountPanel
          name={ctx.profile?.full_name ?? ""}
          email={ctx.user.email ?? ""}
          roleLabel={ROLE_LABEL[ctx.realRole] ?? ctx.realRole}
          emailNotifications={ctx.profile?.email_notifications !== false}
        />
        <div className="space-y-4">
          <AppearancePanel />
          {manager && <WorkspaceNamePanel name={org.name} facts={facts} />}
        </div>
      </div>

      <PausePanel paused={{ ai: flags.data?.ai_paused ?? false, publishing: flags.data?.publishing_paused ?? false }} canChange={manager} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {seesLeads && <AutomationsPanel rules={rules} brandName={brand?.name ?? null} />}
        <div className="space-y-4">
          {manager && (
            <Card className="space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Share2 className="h-4 w-4 text-primary" /> Connections
              </h2>
              <p className="text-xs text-muted-foreground">
                {channels.length === 0 ? "No social accounts connected yet." : `${channels.length} social account${channels.length === 1 ? "" : "s"} connected.`}
                {broken > 0 && <span className="text-destructive"> {broken} need{broken === 1 ? "s" : ""} reconnecting.</span>}
              </p>
              <Link href="/settings/channels" className="btn-ghost inline-flex min-h-[40px] w-fit items-center text-xs">
                Manage channels
              </Link>
            </Card>
          )}
          <Card className="space-y-3 p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Building2 className="h-4 w-4 text-primary" /> Business profile
            </h2>
            <p className="text-xs text-muted-foreground">The brand knowledge every part of the app writes from.</p>
            <Link href="/clients" className="btn-ghost inline-flex min-h-[40px] w-fit items-center text-xs">
              Manage business profile
            </Link>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {more.map((m) => (
          <Link key={m.href} href={m.href} className="card group flex items-start gap-3 p-5">
            <m.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>
              <span className="block text-sm font-semibold text-foreground group-hover:text-primary">{m.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{m.hint}</span>
            </span>
          </Link>
        ))}
      </div>
    </AppShell>
  );
}
