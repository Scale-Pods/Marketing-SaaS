import Link from "next/link";
import { Plus } from "lucide-react";
import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { toPostViews } from "@/lib/server-only/post-views";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { loadPlanPlaces } from "@/lib/plan-places";
import { PageHeader } from "@/components/ui/PageHeader";
import { PublishingView } from "@/components/publishing/PublishingView";
import type { ContentItemMedia, ScheduledPost, SocialAccount } from "@growth-os/db";
import type { PostView } from "@/components/posts/types";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSTS = 300;
const READY = 60;

export default async function PublishingPage({ searchParams }: { searchParams: Promise<{ post?: string | string[] }> }) {
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brand } = ctx;
  const { post: postParam } = await searchParams;

  // Whether a post must be approved first is the database's decision.
  const accessRes = await supabase.rpc("my_review_access", { p_org: org.id });
  const approvalRequired = accessRes.data?.[0]?.maker_checker ?? false;

  let postsQuery = supabase.from("scheduled_posts").select("*").eq("org_id", org.id);
  let accountsQuery = supabase.from("social_accounts").select("*").eq("org_id", org.id);
  // Content that may be published and is not on the schedule yet.
  let readyQuery = supabase
    .from("content_items")
    .select("id, brand_id, title, type, status, platform, post_caption, created_at, plan_post_id")
    .eq("org_id", org.id)
    .in("status", approvalRequired ? ["approved"] : ["ready", "approved"]);
  if (brand) {
    postsQuery = postsQuery.eq("brand_id", brand.id);
    accountsQuery = accountsQuery.eq("brand_id", brand.id);
    readyQuery = readyQuery.eq("brand_id", brand.id);
  }

  const [postsRes, accountsRes, readyRes] = await Promise.all([
    postsQuery.order("created_at", { ascending: false }).limit(POSTS),
    accountsQuery.order("created_at", { ascending: true }),
    readyQuery.order("updated_at", { ascending: false }).limit(READY),
  ]);
  // Empty lists would read as "nothing is waiting": say that they could not be loaded instead.
  if (postsRes.error || accountsRes.error || readyRes.error) throw new Error("Publishing could not be loaded.");

  const accounts = (accountsRes.data ?? []) as SocialAccount[];
  const rows = (postsRes.data ?? []) as ScheduledPost[];
  const posts = await toPostViews(supabase, org.id, rows, accounts);

  const readyRows = readyRes.data ?? [];
  const places = await loadPlanPlaces(readyRows.map((r) => r.plan_post_id));
  const mediaRes = readyRows.length
    ? await supabase
        .from("content_item_media")
        .select("content_item_id, kind, path, thumb_path")
        .eq("org_id", org.id)
        .in("content_item_id", readyRows.map((r) => r.id))
        .order("position", { ascending: true })
    : { data: [] };
  const media = (mediaRes.data ?? []) as Pick<ContentItemMedia, "content_item_id" | "kind" | "path" | "thumb_path">[];
  const urls = await signMediaPaths(org.id, media.flatMap((m) => [m.path, m.thumb_path]));
  const ready = readyRows.map((r) => ({
    id: r.id,
    brandId: r.brand_id,
    title: r.title ?? "Untitled post",
    type: r.type,
    status: r.status,
    platform: r.platform,
    caption: r.post_caption ?? "",
    createdAt: r.created_at,
    plan: (r.plan_post_id && places.get(r.plan_post_id)) || null,
    files: media
      .filter((m) => m.content_item_id === r.id)
      .map((m) => ({ kind: m.kind === "pdf" ? ("pdf" as const) : m.kind === "video" ? ("video" as const) : ("image" as const), url: urls[m.path] ?? null, thumb: (m.thumb_path && urls[m.thumb_path]) || null })),
  }));

  // A notification link names one post. It may belong to another brand than the one selected.
  let openPost: PostView | null = null;
  if (typeof postParam === "string" && UUID.test(postParam)) {
    openPost = posts.find((p) => p.id === postParam) ?? null;
    if (!openPost) {
      const { data: row } = await supabase.from("scheduled_posts").select("*").eq("org_id", org.id).eq("id", postParam).maybeSingle();
      if (row) {
        const linked = row as ScheduledPost;
        const { data: account } = await supabase.from("social_accounts").select("*").eq("org_id", org.id).eq("id", linked.social_account_id).maybeSingle();
        openPost = (await toPostViews(supabase, org.id, [linked], account ? [account as SocialAccount] : []))[0] ?? null;
      }
    }
  }

  // What this person may do here. The server and the database check again on every change.
  const level = ctx.features.find((f) => f.feature === "publishing")?.level ?? "none";
  const canManage = level === "edit" || level === "full";
  const { data: switches, error: switchError } = await supabase.from("organizations").select("publishing_paused").eq("id", org.id).maybeSingle();
  if (switchError) throw new Error("Publishing could not be loaded.");

  return (
    <>
      <JourneyBar step="publish" />
      <PageHeader
        title="Publishing"
        serifWord="engine"
        subtitle="Post now or schedule what is ready, and see how every post went."
        actions={
          canManage ? (
            <Link href="/publishing/new" className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs">
              <Plus className="h-4 w-4" />
              New post
            </Link>
          ) : undefined
        }
      />
      {switches?.publishing_paused && (
        <p role="alert" className="panel !bg-destructive/10 !p-3 text-xs text-destructive">
          Publishing is paused for this workspace: nothing goes out, and posts that fall due are marked failed.{" "}
          <Link href="/settings" className="font-semibold underline">Settings</Link>
        </p>
      )}
      {rows.length === POSTS && (
        <p role="note" className="panel !p-3 text-xs text-muted-foreground">Showing the latest {POSTS} posts. The calendar has the older ones, month by month.</p>
      )}
      <PublishingView
        posts={posts}
        ready={ready}
        channels={accounts.map((a) => ({ id: a.id, brandId: a.brand_id, platform: a.platform, status: a.status, name: a.display_name }))}
        approvalRequired={approvalRequired}
        canManage={canManage}
        canDelete={canManage && (ctx.role === "owner" || ctx.role === "admin")}
        openPost={openPost}
        openPostMissing={postParam !== undefined && !openPost}
      />
    </>
  );
}
