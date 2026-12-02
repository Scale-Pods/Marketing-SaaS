import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { ReviewView } from "@/components/review/ReviewView";
import type { ReviewCommentItem, ReviewContentItem } from "@/components/review/ReviewPreviewModal";
import type { ContentActivity, ContentComment, ContentItem, ContentItemMedia } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const { data: itemsData } = await supabase
    .from("content_items")
    .select("*")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false })
    .limit(100);

  const rawItems = (itemsData ?? []) as ContentItem[];
  const itemIds = rawItems.map((i) => i.id);
  const mediaByItem = new Map<string, ContentItemMedia[]>();
  const pathsToSign: (string | null | undefined)[] = [];

  if (itemIds.length > 0) {
    const { data: mediaData } = await supabase
      .from("content_item_media")
      .select("*")
      .eq("org_id", org.id)
      .in("content_item_id", itemIds)
      .order("position", { ascending: true });

    for (const m of (mediaData ?? []) as ContentItemMedia[]) {
      const list = mediaByItem.get(m.content_item_id) ?? [];
      list.push(m);
      mediaByItem.set(m.content_item_id, list);
      pathsToSign.push(m.path, m.thumb_path);
    }
  }

  const items: ReviewContentItem[] = rawItems.map((item) => ({
    ...item,
    media: mediaByItem.get(item.id) ?? [],
  }));

  const signedUrls = await signMediaPaths(org.id, pathsToSign);

  // What this person may do (decided by the database), who can be asked to review, and the talk around each item.
  const [accessRes, reviewersRes, commentsRes, activityRes] = await Promise.all([
    supabase.rpc("my_review_access", { p_org: org.id }),
    supabase.rpc("reviewer_options", { p_org: org.id }),
    itemIds.length ? supabase.from("content_comments").select("*").eq("org_id", org.id).in("content_item_id", itemIds).order("created_at", { ascending: true }).limit(500) : Promise.resolve({ data: [] as ContentComment[] }),
    itemIds.length ? supabase.from("content_activity").select("*").eq("org_id", org.id).in("content_item_id", itemIds).neq("kind", "comment").order("created_at", { ascending: true }).limit(500) : Promise.resolve({ data: [] as ContentActivity[] }),
  ]);
  const access = { level: accessRes.data?.[0]?.level ?? 0, makerChecker: accessRes.data?.[0]?.maker_checker ?? false };
  const reviewers = (reviewersRes.data ?? []).map((r) => ({ userId: r.user_id, name: r.full_name?.trim() || "Teammate", role: r.role }));

  const comments = (commentsRes.data ?? []) as ContentComment[];
  const activity = (activityRes.data ?? []) as ContentActivity[];
  const personIds = [...new Set([...comments.map((c) => c.author_id), ...activity.map((a) => a.actor_id)].filter((x): x is string => Boolean(x)))];
  const names = new Map<string, string>();
  if (personIds.length) {
    const { data: people } = await supabase.from("profiles").select("id, full_name, email").in("id", personIds);
    for (const p of people ?? []) names.set(p.id, p.full_name?.trim() || p.email || "Teammate");
  }
  const EVENT_TEXT: Record<ContentActivity["kind"], string> = {
    submitted: "sent this for review",
    approved: "approved this",
    sent_back: "sent this back",
    cancelled: "took this out of review",
    comment: "commented",
    revised: "revised this with AI",
    attached: "added an attachment",
  };
  const commentsByItem: Record<string, ReviewCommentItem[]> = {};
  const push = (itemId: string, entry: ReviewCommentItem) => (commentsByItem[itemId] ??= []).push(entry);
  for (const c of comments) push(c.content_item_id, { id: c.id, author: (c.author_id && names.get(c.author_id)) || "Someone", kind: "comment", body: c.body, createdAt: c.created_at });
  for (const a of activity) {
    const who = (a.actor_id && names.get(a.actor_id)) || "Someone";
    push(a.content_item_id, { id: a.id, author: who, kind: a.kind, body: a.note ? `${EVENT_TEXT[a.kind]}: ${a.note}` : EVENT_TEXT[a.kind], createdAt: a.created_at });
  }
  for (const list of Object.values(commentsByItem)) list.sort((x, y) => x.createdAt.localeCompare(y.createdAt));

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Creative"
        serifWord="review"
        subtitle="Preview mockups, swipe carousels, leave reviewer notes, and approve posts before publishing."
      />
      <ReviewView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        items={items}
        signedUrls={signedUrls}
        me={ctx.user.id}
        access={access}
        reviewers={reviewers}
        commentsByItem={commentsByItem}
      />
    </AppShell>
  );
}
