import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { assessHealth, healthSummary, JOB_KIND_LABELS, type CheckState, type HealthFacts } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { RefreshButton } from "./RefreshButton";

export const dynamic = "force-dynamic";

const STATE: Record<CheckState, { label: string; tone: "green" | "orange" | "grey" | "blue"; dot: string }> = {
  ok: { label: "OK", tone: "green", dot: "bg-primary" },
  attention: { label: "Look", tone: "blue", dot: "bg-sky-400" },
  problem: { label: "Problem", tone: "orange", dot: "bg-destructive" },
  off: { label: "Paused", tone: "grey", dot: "bg-muted-foreground" },
};

const DAY = 86_400_000;

export default async function PlatformPage() {
  const ctx = await getAppContext();
  if (ctx.role !== "owner" && ctx.role !== "admin") redirect("/no-access?feature=platform");
  const { supabase, org, user } = ctx;

  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const countOnly = { count: "exact", head: true } as const;

  const [seen, switches, waiting, scheduled, overdue, failedPosts, channels, websites, rules, failedMessages, balance, failedJobs, email] = await Promise.all([
    supabase.rpc("worker_last_seen"),
    supabase.from("organizations").select("ai_paused, publishing_paused").eq("id", org.id).single(),
    supabase.from("jobs").select("id", countOnly).eq("org_id", org.id).eq("status", "queued").lt("created_at", ago(15 * 60_000)).gt("created_at", ago(DAY)),
    supabase.from("scheduled_posts").select("id", countOnly).eq("org_id", org.id).eq("status", "scheduled"),
    supabase.from("scheduled_posts").select("id", countOnly).eq("org_id", org.id).eq("status", "scheduled").lt("scheduled_for", ago(10 * 60_000)),
    supabase.from("scheduled_posts").select("id, caption, last_error_message, updated_at", { count: "exact" }).eq("org_id", org.id).eq("status", "failed").gte("updated_at", ago(7 * DAY)).order("updated_at", { ascending: false }).limit(10),
    supabase.from("social_accounts").select("status").eq("org_id", org.id).neq("status", "disconnected"),
    supabase.from("blog_sites").select("status").eq("org_id", org.id).neq("status", "disconnected"),
    supabase.from("comment_automations").select("paused_reason").eq("org_id", org.id).eq("enabled", true),
    supabase.from("leads").select("id, commenter_username, dm_error, updated_at", { count: "exact" }).eq("org_id", org.id).eq("dm_status", "failed").gte("updated_at", ago(7 * DAY)).order("updated_at", { ascending: false }).limit(10),
    supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle(),
    supabase.from("jobs").select("id, kind, error_message, created_at", { count: "exact" }).eq("org_id", org.id).eq("status", "failed").neq("kind", "dummy").gte("created_at", ago(7 * DAY)).order("created_at", { ascending: false }).limit(10),
    supabase.from("notifications").select("email_state, email_detail").eq("org_id", org.id).eq("user_id", user.id).in("email_state", ["sent", "skipped", "failed"]).order("created_at", { ascending: false }).limit(1),
  ]);
  // A check that could not be read must not show as fine.
  const unread = [seen, switches, waiting, scheduled, overdue, failedPosts, channels, websites, rules, failedMessages, balance, failedJobs, email].find((r) => r.error);
  if (unread) throw new Error(`Could not check the platform: ${unread.error?.message || "a read failed"}`);

  const sent = email.data?.[0];
  const facts: HealthFacts = {
    now,
    workerSeenAt: seen.data ?? null,
    waitingJobs: waiting.count ?? 0,
    publishingPaused: switches.data!.publishing_paused,
    aiPaused: switches.data!.ai_paused,
    posts: { scheduled: scheduled.count ?? 0, overdue: overdue.count ?? 0, failed: failedPosts.count ?? 0 },
    channels: { total: channels.data!.length, broken: channels.data!.filter((c) => c.status !== "active").length },
    websites: { total: websites.data!.length, broken: websites.data!.filter((w) => w.status !== "active").length },
    messages: { automations: rules.data!.length, paused: rules.data!.filter((r) => r.paused_reason).length, failed: failedMessages.count ?? 0 },
    ai: {
      credits: balance.data?.balance ?? 0,
      trialEnded: org.plan_id === "trial" && !!org.trial_ends_at && Date.parse(org.trial_ends_at) < now.getTime(),
      failed: failedJobs.count ?? 0,
    },
    email: sent ? { state: sent.email_state as "sent" | "skipped" | "failed", detail: sent.email_detail } : null,
  };
  const checks = assessHealth(facts);
  const summary = healthSummary(checks);

  const problems = [
    ...failedPosts.data!.map((p) => ({ id: p.id, at: p.updated_at, what: "Post did not go out", name: p.caption.trim().split("\n")[0]?.slice(0, 80) ?? "", why: p.last_error_message, href: `/publishing?post=${p.id}` })),
    ...failedJobs.data!.map((j) => ({ id: j.id, at: j.created_at, what: `${JOB_KIND_LABELS[j.kind]?.label ?? j.kind} failed`, name: "", why: j.error_message, href: JOB_KIND_LABELS[j.kind]?.href ?? "/dashboard" })),
    ...failedMessages.data!.map((l) => ({ id: l.id, at: l.updated_at, what: "Message not sent", name: `@${l.commenter_username}`, why: l.dm_error, href: "/leads" })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 15);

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
      <PageHeader title="Platform" serifWord="health" subtitle="Whether everything this workspace relies on is working, and what went wrong lately." />

      <div role="status" className="card flex flex-wrap items-center justify-between gap-3 !p-5">
        <p className="flex items-center gap-3 text-base font-semibold text-foreground">
          <span className={`h-3 w-3 rounded-full ${STATE[summary.state].dot}`} aria-hidden />
          {summary.text}
        </p>
        <RefreshButton />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {checks.map((c) => (
          <Card key={c.key} className="space-y-2 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{c.label}</h2>
              <Badge tone={STATE[c.state].tone}>{STATE[c.state].label}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">{c.detail}</p>
            {c.href && (
              <Link href={c.href} className="inline-block text-xs font-semibold text-primary underline">
                {c.link}
              </Link>
            )}
          </Card>
        ))}
      </div>

      <Card className="space-y-3 p-5">
        <h2 className="text-base font-semibold text-foreground">What went wrong in the last 7 days</h2>
        {problems.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing.</p>
        ) : (
          <ul className="space-y-2">
            {problems.map((p) => (
              <li key={p.id} className="panel flex flex-wrap items-start justify-between gap-3 !p-3 text-xs">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">
                    {p.what}
                    {p.name && <span className="font-normal text-muted-foreground"> · {p.name}</span>}
                  </span>
                  <span className="block text-muted-foreground">{p.why ?? "No reason was recorded."}</span>
                  <span className="block text-muted-foreground">{formatDistanceToNow(new Date(p.at), { addSuffix: true })}</span>
                </span>
                <Link href={p.href} className="btn-ghost inline-flex min-h-[36px] shrink-0 items-center text-xs">
                  Open
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </AppShell>
  );
}
