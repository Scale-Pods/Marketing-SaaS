import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { loadPlanPlaces } from "@/lib/plan-places";
import { ReviewView } from "@/components/review/ReviewView";
import type { ReviewAttachment, ReviewCommentItem, ReviewContentItem } from "@/components/review/types";
import type { ContentActivity, ContentAttachment, ContentComment, ContentItem, ContentItemMedia, ContentMediaHistory } from "@growth-os/db";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ item?: string | string[] }> }) {
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brand, brands } = ctx;

  const { data: itemsData } = await supabase
    .from("content_items")
    .select("*, post_caption")
    .eq("org_id", org.id)
    .neq("status", "archived")
    .order("created_at", { ascending: false })
    .limit(200);

  const rawItems = (itemsData ?? []) as ContentItem[];

  // A notification or email links to one post (?item=). Load it even when it is older than the latest 100.
  const { item: itemParam } = await searchParams;
  const linkedId = typeof itemParam === "string" ? itemParam : null;
  if (linkedId && UUID.test(linkedId) && !rawItems.some((i) => i.id === linkedId)) {
    const { data: linked } = await supabase.from("content_items").select("*, post_caption").eq("org_id", org.id).eq("id", linkedId).maybeSingle();
    if (linked) rawItems.push(linked as ContentItem);
  }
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

  const earlierByItem = new Map<string, ContentMediaHistory[]>();
  if (itemIds.length > 0) {
    const { data: history, error } = await supabase.from("content_media_history").select("*").eq("org_id", org.id).in("content_item_id", itemIds).order("number").order("position").limit(1000);
    // Without them a replaced picture would look as though there never was another.
    if (error) throw new Error(`Earlier versions could not be loaded: ${error.message}`);
    for (const m of (history ?? []) as ContentMediaHistory[]) {
      earlierByItem.set(m.content_item_id, [...(earlierByItem.get(m.content_item_id) ?? []), m]);
      pathsToSign.push(m.path);
    }
  }

  // Attachments (files and links) and the requests waiting on this person.
  const [attachRes, pendingRes] = await Promise.all([
    itemIds.length
      ? supabase.from("content_attachments").select("*").eq("org_id", org.id).in("content_item_id", itemIds).order("created_at", { ascending: true }).limit(500)
      : Promise.resolve({ data: [] as ContentAttachment[] }),
    itemIds.length
      ? supabase.from("review_requests").select("content_item_id").eq("org_id", org.id).eq("status", "pending").eq("reviewer_id", ctx.user.id).in("content_item_id", itemIds)
      : Promise.resolve({ data: [] as { content_item_id: string }[] }),
  ]);
  const attachments = (attachRes.data ?? []) as ContentAttachment[];
  const sentToMe = [...new Set((pendingRes.data ?? []).map((r) => r.content_item_id))];
  for (const a of attachments) pathsToSign.push(a.path);

  const signedUrls = await signMediaPaths(org.id, pathsToSign);

  // What this person may do (decided by the database), who can be asked to review, and the talk around each item.
  const [accessRes, selfRes, reviewersRes, commentsRes, activityRes, uploadRes, writeRes, stepNamesRes] = await Promise.all([
    supabase.rpc("my_review_access", { p_org: org.id }),
    supabase.rpc("can_self_approve", { p_org: org.id }),
    supabase.rpc("reviewer_options", { p_org: org.id }),
    itemIds.length ? supabase.from("content_comments").select("*").eq("org_id", org.id).in("content_item_id", itemIds).order("created_at", { ascending: true }).limit(500) : Promise.resolve({ data: [] as ContentComment[] }),
    itemIds.length ? supabase.from("content_activity").select("*").eq("org_id", org.id).in("content_item_id", itemIds).neq("kind", "comment").order("created_at", { ascending: true }).limit(500) : Promise.resolve({ data: [] as ContentActivity[] }),
    // Uploading needs Edit on Studio and writing posts needs Edit on Publishing: the same checks the server makes.
    supabase.rpc("my_feature_level", { p_org: org.id, p_feature: "studio" }),
    supabase.rpc("my_feature_level", { p_org: org.id, p_feature: "publishing" }),
    supabase.from("approval_steps").select("name").eq("org_id", org.id).order("position"),
  ]);
  const approvalRequired = accessRes.data?.[0]?.maker_checker ?? false;
  // A failed read must not look like "no steps": the screen would then offer what the database refuses.
  if (stepNamesRes.error) throw new Error(`Could not load the approval steps: ${stepNamesRes.error.message}`);
  const stepNames = approvalRequired ? (stepNamesRes.data ?? []).map((s) => s.name) : [];
  const waitingIds = rawItems.filter((i) => i.status === "ready" || i.status === "in_review").map((i) => i.id);
  const stepRes = stepNames.length && waitingIds.length ? await supabase.rpc("review_steps", { p_org: org.id, p_items: waitingIds }) : null;
  if (stepRes?.error) throw new Error(`Could not load the approval steps: ${stepRes.error.message}`);
  const steps = new Map(
    (stepRes?.data ?? []).map((s) => [s.item_id, { step: s.step, steps: s.steps, name: s.step_name ?? `Step ${s.step}`, canApprove: s.can_approve, canSendBack: s.can_send_back, named: s.named, waitingFor: s.waiting_for }]),
  );
  // "Sent to me" with steps: the posts whose current step names this person and that they may approve.
  for (const i of rawItems) if (i.status === "in_review" && steps.get(i.id)?.named && steps.get(i.id)?.canApprove && !sentToMe.includes(i.id)) sentToMe.push(i.id);
  const selfApprove = selfRes.data === true;
  // `makerChecker` here means "someone else has to approve my work": not true while I am the only approver.
  const access = {
    level: accessRes.data?.[0]?.level ?? 0,
    makerChecker: approvalRequired && !selfApprove,
    approvalRequired,
    selfApprove,
    canUpload: (uploadRes.data ?? 0) >= 2,
    canWrite: (writeRes.data ?? 0) >= 2,
    stepNames,
  };
  const reviewers = (reviewersRes.data ?? []).map((r) => ({ userId: r.user_id, name: r.full_name?.trim() || "Teammate", role: r.role }));

  const comments = (commentsRes.data ?? []) as ContentComment[];
  const activity = (activityRes.data ?? []) as ContentActivity[];
  const personIds = [...new Set([...comments.map((c) => c.author_id), ...activity.map((a) => a.actor_id), ...attachments.map((a) => a.uploaded_by), ...rawItems.flatMap((i) => [i.reviewer_id, i.submitted_by])].filter((x): x is string => Boolean(x)))];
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
    reopened: "changed this post",
  };
  const commentsByItem: Record<string, ReviewCommentItem[]> = {};
  const push = (itemId: string, entry: ReviewCommentItem) => (commentsByItem[itemId] ??= []).push(entry);
  for (const c of comments) push(c.content_item_id, { id: c.id, author: (c.author_id && names.get(c.author_id)) || "Someone", kind: "comment", body: c.body, createdAt: c.created_at });
  for (const a of activity) {
    const who = (a.actor_id && names.get(a.actor_id)) || "Someone";
    push(a.content_item_id, { id: a.id, author: who, kind: a.kind, body: a.note ? `${EVENT_TEXT[a.kind]}: ${a.note}` : EVENT_TEXT[a.kind], createdAt: a.created_at });
  }
  for (const list of Object.values(commentsByItem)) list.sort((x, y) => x.createdAt.localeCompare(y.createdAt));

  // Activity is oldest first, so the last note wins.
  const sentBackNotes = new Map<string, string>();
  for (const a of activity) if (a.kind === "sent_back" && a.note) sentBackNotes.set(a.content_item_id, a.note);
  const places = await loadPlanPlaces(rawItems.map((i) => i.plan_post_id));
  const items: ReviewContentItem[] = rawItems.map((item) => ({
    ...item,
    media: mediaByItem.get(item.id) ?? [],
    earlier: earlierByItem.get(item.id) ?? [],
    sentBackNote: sentBackNotes.get(item.id) ?? null,
    reviewerName: (item.reviewer_id && names.get(item.reviewer_id)) || null,
    sentByName: (item.submitted_by && names.get(item.submitted_by)) || null,
    approvalStep: steps.get(item.id) ?? null,
    plan: (item.plan_post_id && places.get(item.plan_post_id)) || null,
  }));

  const attachmentsByItem: Record<string, ReviewAttachment[]> = {};
  for (const a of attachments) {
    // A file shows only when we could sign it (it is inside this workspace); a link is shown as given.
    const url = a.link_url ?? (a.path ? signedUrls[a.path] : undefined) ?? null;
    (attachmentsByItem[a.content_item_id] ??= []).push({
      id: a.id,
      name: a.name,
      kind: a.link_url ? "link" : "file",
      url,
      contentType: a.content_type,
      sizeBytes: a.size_bytes,
      uploadedBy: a.uploaded_by,
      addedBy: (a.uploaded_by && names.get(a.uploaded_by)) || "Someone",
      createdAt: a.created_at,
    });
  }

  return (
    <>
      <JourneyBar step="review" />
      <ReviewView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        items={items}
        signedUrls={signedUrls}
        me={ctx.user.id}
        access={access}
        reviewers={reviewers}
        commentsByItem={commentsByItem}
        attachmentsByItem={attachmentsByItem}
        sentToMe={sentToMe}
        linkedId={linkedId}
      />
    </>
  );
}
