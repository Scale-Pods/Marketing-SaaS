import Link from "next/link";
import { Plus, Wand2 } from "lucide-react";
import { gridRange, parseMonthKey } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { toPostViews } from "@/lib/server-only/post-views";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { CalendarView } from "@/components/calendar/CalendarView";
import type { ScheduledPost, SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

const LIMIT = 500;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const month = parseMonthKey((await searchParams).month, new Date().toISOString().slice(0, 7));
  const { from, to } = gridRange(month);

  // Only what can sit on this month's six weeks: scheduled or published in them, or failed with no time left.
  let postsQuery = supabase
    .from("scheduled_posts")
    .select("*")
    .eq("org_id", org.id)
    .or(
      `and(scheduled_for.gte."${from}",scheduled_for.lt."${to}"),and(published_at.gte."${from}",published_at.lt."${to}"),and(status.eq.failed,scheduled_for.is.null,created_at.gte."${from}",created_at.lt."${to}")`,
    );
  let accountsQuery = supabase.from("social_accounts").select("*").eq("org_id", org.id);
  if (brand) {
    postsQuery = postsQuery.eq("brand_id", brand.id);
    accountsQuery = accountsQuery.eq("brand_id", brand.id);
  }

  const [postsRes, accountsRes] = await Promise.all([postsQuery.order("scheduled_for", { ascending: true }).limit(LIMIT), accountsQuery]);
  // An empty calendar would read as "nothing is scheduled": say that it could not be loaded instead.
  if (postsRes.error || accountsRes.error) throw new Error("The calendar could not be loaded.");
  const rows = (postsRes.data ?? []) as ScheduledPost[];
  const posts = await toPostViews(supabase, org.id, rows, (accountsRes.data ?? []) as SocialAccount[]);

  // What this person may do here. The server checks again on every change.
  const canDo = (feature: string) => ["edit", "full"].includes(ctx.features.find((f) => f.feature === feature)?.level ?? "none");
  const canManage = canDo("publishing");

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
        title="Publishing"
        serifWord="calendar"
        subtitle="Every post with a date: scheduled, published or failed. Click a day to see it or add to it, click a post to view or change it."
        actions={
          <>
            {canDo("studio") && (
              <Link href="/studio" className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 !px-3.5 text-xs">
                <Wand2 className="h-4 w-4" />
                Create post
              </Link>
            )}
            {canManage && (
              <Link href="/publishing/new" className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs">
                <Plus className="h-4 w-4" />
                New post
              </Link>
            )}
          </>
        }
      />
      {rows.length === LIMIT && (
        <p role="note" className="panel !p-3 text-xs text-muted-foreground">This period has more than {LIMIT} posts. Only the first {LIMIT} are shown here; Publishing lists them all.</p>
      )}
      <CalendarView posts={posts} month={month} canManage={canManage} />
    </AppShell>
  );
}
