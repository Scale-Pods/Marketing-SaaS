import Link from "next/link";
import { Plus, Wand2 } from "lucide-react";
import { gridRange, parseMonthKey } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { CalendarView } from "@/components/calendar/CalendarView";
import type { CalendarFile, CalendarPost } from "@/components/calendar/types";
import type { ScheduledPost, SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

const LIMIT = 500;

type StoredFile = { asset_id?: unknown; path?: unknown; kind?: unknown };
const filesOf = (post: ScheduledPost) => (Array.isArray(post.media) ? post.media : []) as StoredFile[];
const fileKind = (kind: unknown): CalendarFile["kind"] => (kind === "pdf" ? "pdf" : kind === "video" || kind === "post-video" ? "video" : "image");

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
  const accounts = new Map(((accountsRes.data ?? []) as SocialAccount[]).map((a) => [a.id, a]));

  // A post holds either an upload's id (written in the composer) or a file path (copied from its content).
  const assetIds = [...new Set(rows.flatMap((p) => filesOf(p).map((f) => f.asset_id)).filter((x): x is string => typeof x === "string"))];
  const itemIds = [...new Set(rows.map((p) => p.content_item_id).filter((x): x is string => Boolean(x)))];
  const [assetRes, itemMediaRes] = await Promise.all([
    assetIds.length ? supabase.from("media_assets").select("id, path, kind").eq("org_id", org.id).in("id", assetIds) : Promise.resolve({ data: [] as { id: string; path: string; kind: string }[] }),
    itemIds.length ? supabase.from("content_item_media").select("path, thumb_path").eq("org_id", org.id).in("content_item_id", itemIds) : Promise.resolve({ data: [] as { path: string; thumb_path: string | null }[] }),
  ]);
  const assets = new Map((assetRes.data ?? []).map((a) => [a.id, a]));
  const thumbs = new Map((itemMediaRes.data ?? []).map((m) => [m.path, m.thumb_path]));

  const stored = rows.map((post) =>
    filesOf(post).flatMap((f) => {
      const asset = typeof f.asset_id === "string" ? assets.get(f.asset_id) : undefined;
      const path = asset?.path ?? (typeof f.path === "string" ? f.path : null);
      return path ? [{ kind: fileKind(asset?.kind ?? f.kind), path, thumb: thumbs.get(path) ?? null }] : [];
    }),
  );
  const urls = await signMediaPaths(org.id, stored.flatMap((list) => list.flatMap((f) => [f.path, f.thumb])));

  const posts: CalendarPost[] = rows.map((p, i) => {
    const account = accounts.get(p.social_account_id);
    return {
      id: p.id,
      status: p.status,
      caption: p.caption ?? "",
      scheduledFor: p.scheduled_for,
      publishedAt: p.published_at,
      createdAt: p.created_at,
      postUrl: p.post_url,
      error: p.last_error_message,
      contentItemId: p.content_item_id,
      story: (p.platform_options as { placement?: unknown } | null)?.placement === "story",
      platform: account?.platform ?? null,
      accountName: account?.display_name ?? null,
      files: stored[i]!.map((f) => ({ kind: f.kind, url: urls[f.path] ?? null, thumb: (f.thumb && urls[f.thumb]) || null })),
    };
  });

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
