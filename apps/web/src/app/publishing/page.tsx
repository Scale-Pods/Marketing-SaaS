import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { PublishingConsole, type PublishingPostItem, type ReadyItem } from "@/components/publishing/PublishingConsole";
import type { ScheduledPost, SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PublishingPage({ searchParams }: { searchParams: Promise<{ post?: string | string[] }> }) {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const { post: postParam } = await searchParams;

  // 1. Load posts for org (and brand if selected)
  let postsQuery = supabase
    .from("scheduled_posts")
    .select("*")
    .eq("org_id", org.id);

  if (brand) {
    postsQuery = postsQuery.eq("brand_id", brand.id);
  }

  const { data: postsData } = await postsQuery.order("created_at", { ascending: false });
  const rawPosts = (postsData ?? []) as ScheduledPost[];

  // Content that may be published and is not on the schedule yet. The database decides the plan rule.
  const accessRes = await supabase.rpc("my_review_access", { p_org: org.id });
  const approvalRequired = accessRes.data?.[0]?.maker_checker ?? false;
  let readyQuery = supabase
    .from("content_items")
    .select("id, title, type, status, post_caption")
    .eq("org_id", org.id)
    .in("status", approvalRequired ? ["approved"] : ["ready", "approved"]);
  if (brand) readyQuery = readyQuery.eq("brand_id", brand.id);
  const { data: readyData } = await readyQuery.order("updated_at", { ascending: false }).limit(12);
  const ready: ReadyItem[] = (readyData ?? []).map((r) => ({ id: r.id, title: r.title ?? "Untitled post", type: r.type, status: r.status, caption: r.post_caption ?? "" }));

  // 2. Load social accounts
  let accountsQuery = supabase
    .from("social_accounts")
    .select("*")
    .eq("org_id", org.id);

  if (brand) {
    accountsQuery = accountsQuery.eq("brand_id", brand.id);
  }

  const { data: accountsData } = await accountsQuery;
  const accounts = (accountsData ?? []) as SocialAccount[];
  const accountsById = new Map(accounts.map((a) => [a.id, a]));

  // 3. Load publish attempts for failure reasons
  const failedIds = rawPosts.filter((p) => p.status === "failed").map((p) => p.id);
  const errorMessages = new Map<string, string>();

  if (failedIds.length > 0) {
    const { data: attempts } = await supabase
      .from("publish_attempts")
      .select("post_id, error_message")
      .in("post_id", failedIds)
      .order("started_at", { ascending: false });

    if (attempts) {
      for (const att of attempts) {
        if (!errorMessages.has(att.post_id) && att.error_message) {
          errorMessages.set(att.post_id, att.error_message);
        }
      }
    }
  }

  const posts: PublishingPostItem[] = rawPosts.map((p) => ({
    ...p,
    account: accountsById.get(p.social_account_id),
    error: errorMessages.get(p.id) || p.last_error_message || null,
  }));

  // 4. A notification link names one post. It may belong to another brand than the one selected.
  let openPost: PublishingPostItem | null = null;
  if (typeof postParam === "string" && UUID.test(postParam)) {
    openPost = posts.find((p) => p.id === postParam) ?? null;
    if (!openPost) {
      const { data: row } = await supabase.from("scheduled_posts").select("*").eq("org_id", org.id).eq("id", postParam).maybeSingle();
      if (row) {
        const linked = row as ScheduledPost;
        const { data: account } = await supabase.from("social_accounts").select("*").eq("org_id", org.id).eq("id", linked.social_account_id).maybeSingle();
        openPost = { ...linked, account: (account as SocialAccount | null) ?? undefined, error: linked.last_error_message };
      }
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
        title="Publishing"
        serifWord="engine"
        subtitle="Distribution queue, live publication statuses, and retry controls across all channels."
      />
      <PublishingConsole posts={posts} ready={ready} approvalRequired={approvalRequired} openPost={openPost} openPostMissing={postParam !== undefined && !openPost} />
    </AppShell>
  );
}
