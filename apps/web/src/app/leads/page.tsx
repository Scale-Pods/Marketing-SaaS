import type { CommentAutomation, Lead } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { postLabels } from "@/lib/server-only/post-labels";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { LeadsView, type LeadItem } from "@/components/leads/LeadsView";

export const dynamic = "force-dynamic";

/** The database returns at most this many rows in one read. */
const MAX_ROWS = 1000;
const REPLY_WINDOW_MS = 7 * 86_400_000;

type Rule = Pick<
  CommentAutomation,
  "id" | "scheduled_post_id" | "provider_post_id" | "post_url" | "post_caption" | "enabled" | "paused_reason" | "sync_requested_at" | "sync_started_at" | "synced_at" | "sync_error"
>;

/** The line under a lead that explains its status. */
function reasonFor(lead: Lead, rule: Rule | undefined): string | null {
  switch (lead.dm_status) {
    case "failed":
      return lead.dm_error;
    case "expired":
      return "More than 7 days passed since the comment, so a private message is no longer allowed.";
    case "pending":
      if (!rule) return "Waiting: the automation was removed.";
      if (rule.paused_reason) return `Waiting: ${rule.paused_reason}`;
      if (!rule.enabled) return "Waiting: the automation is switched off.";
      return lead.attempts > 0 && lead.dm_error ? `Will try again. ${lead.dm_error}` : null;
    default:
      return null;
  }
}

export default async function LeadsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;

  const noAccess = ctx.features.find((f) => f.feature === "leads")?.level === "none";

  let leads: LeadItem[] = [];
  let truncated = false;
  let needsReconnect = false;
  let testData = false;
  let updating = false;
  let hasAutomation = false;
  let readJob: { id: string; status: string; error: string | null } | null = null;
  const syncProblems: string[] = [];

  if (brand && !noAccess) {
    // Row-level security decides who sees these.
    const [rows, automations, accounts, jobs] = await Promise.all([
      supabase.from("leads").select("*").eq("org_id", org.id).eq("brand_id", brand.id).order("commented_at", { ascending: false }).limit(MAX_ROWS),
      supabase
        .from("comment_automations")
        .select("id, scheduled_post_id, provider_post_id, post_url, post_caption, enabled, paused_reason, sync_requested_at, sync_started_at, synced_at, sync_error")
        .eq("org_id", org.id)
        .eq("brand_id", brand.id),
      supabase.from("social_accounts").select("platform, provider, status").eq("org_id", org.id).eq("brand_id", brand.id),
      supabase.from("jobs").select("id, status, error_message").eq("org_id", org.id).eq("brand_id", brand.id).eq("kind", "comments.read").order("created_at", { ascending: false }).limit(1),
    ]);
    // A failed read shows the error page, never an empty list that looks like "no leads".
    const failed = rows.error ?? automations.error ?? accounts.error;
    if (failed) throw new Error(`Could not load leads: ${failed.message}`);

    const found = (rows.data ?? []) as Lead[];
    const rules = (automations.data ?? []) as Rule[];
    truncated = found.length === MAX_ROWS;
    hasAutomation = rules.length > 0;
    const latest = jobs.data?.[0];
    // A finished read is in the list; a running or failed one is shown until the next.
    if (latest && latest.status !== "done") readJob = { id: latest.id, status: latest.status, error: latest.error_message };

    const instagram = (accounts.data ?? []).filter((a) => a.platform === "instagram");
    needsReconnect = instagram.some((a) => a.status === "needs_reconnect");
    testData = instagram.some((a) => a.provider === "fake");

    const labels = await postLabels(supabase, org.id, found.flatMap((l) => (l.scheduled_post_id ? [l.scheduled_post_id] : [])));
    const byId = new Map(rules.map((r) => [r.id, r]));
    // posts added by their link have no row of their own here: the automation knows what to call them
    const pasted = new Map(rules.filter((r) => !r.scheduled_post_id).map((r) => [r.provider_post_id, r.post_caption?.split("\n")[0] || r.post_url || "Post without text"]));
    const now = Date.now();

    leads = found.map((l) => {
      const rule = l.automation_id ? byId.get(l.automation_id) : undefined;
      const status = l.dm_status === "sending" ? "pending" : l.dm_status;
      return {
        id: l.id,
        postId: l.scheduled_post_id ?? l.provider_post_id,
        postTitle: (l.scheduled_post_id ? labels.get(l.scheduled_post_id) : pasted.get(l.provider_post_id)) || "Post without text",
        username: l.commenter_username,
        comment: l.comment_text,
        matchedKeyword: l.matched_keyword,
        dmStatus: status,
        reason: reasonFor(l, rule),
        publicReplyFailed: l.public_reply_status === "failed",
        canRetry: l.dm_status === "failed" && now - Date.parse(l.commented_at) < REPLY_WINDOW_MS,
        commentedAt: new Date(l.commented_at).toISOString(),
      };
    });

    // Something is on its way: a message about to be sent, or a sync asked for.
    updating = found.some((l) => {
      const rule = l.automation_id ? byId.get(l.automation_id) : undefined;
      return l.dm_status === "sending" || (l.dm_status === "pending" && l.attempts === 0 && !!rule?.enabled && !rule.paused_reason);
    });
    for (const r of rules) {
      const waiting = r.sync_requested_at && (!r.synced_at || r.sync_requested_at > r.synced_at);
      if (r.sync_started_at || (waiting && r.enabled && !r.paused_reason)) updating = true;
      if (r.sync_error && !syncProblems.includes(r.sync_error)) syncProblems.push(r.sync_error);
    }
  }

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
        title="Captured"
        serifWord="leads"
        subtitle="Everyone who commented on your Instagram posts, and whether they were sent your message."
      />
      <LeadsView
        key={brand?.id ?? "none"}
        brands={ctx.brands}
        brandId={brand?.id ?? null}
        noAccess={noAccess}
        leads={leads}
        truncated={truncated}
        needsReconnect={needsReconnect}
        testData={testData}
        updating={updating}
        hasAutomation={hasAutomation}
        readJob={readJob}
        syncProblems={syncProblems}
      />
    </AppShell>
  );
}
