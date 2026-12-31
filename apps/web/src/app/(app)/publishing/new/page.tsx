import Link from "next/link";
import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { aiFile, isDayKey } from "@growth-os/shared";
import { blockedReason } from "@/lib/publish-rules";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { loadPlanPlaces, type PlanPlace } from "@/lib/plan-places";
import { PlanLine } from "@/components/journey/PlanLine";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { PostComposer, type ComposerItem } from "@/components/composer/PostComposer";
import type { ContentItemMedia, SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ item?: string | string[]; date?: string | string[] }> }) {
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brand } = ctx;
  const { item: itemParam, date } = await searchParams;
  // Set when the post was started from a day on the calendar: the time field opens on that day.
  const day = typeof date === "string" && isDayKey(date) ? date : null;
  const itemId = typeof itemParam === "string" && UUID.test(itemParam) ? itemParam : null;

  // What this person may do, decided by the database.
  const [accessRes, selfRes] = await Promise.all([supabase.rpc("my_review_access", { p_org: org.id }), supabase.rpc("can_self_approve", { p_org: org.id })]);
  const approvalRequired = accessRes.data?.[0]?.maker_checker ?? false;
  const reviewLevel = accessRes.data?.[0]?.level ?? 0;

  let item: ComposerItem | null = null;
  let brandId = brand?.id ?? "";
  let brandName = brand?.name ?? org.name;
  let missing = false;
  let place: PlanPlace | null = null;

  if (itemParam !== undefined) {
    const { data: row } = itemId
      ? await supabase.from("content_items").select("*, post_caption").eq("org_id", org.id).eq("id", itemId).maybeSingle()
      : { data: null };
    if (!row) {
      missing = true;
    } else {
      const { data: mediaData } = await supabase
        .from("content_item_media")
        .select("*")
        .eq("org_id", org.id)
        .eq("content_item_id", row.id)
        .order("position", { ascending: true });
      const files = (mediaData ?? []) as ContentItemMedia[];
      const urls = await signMediaPaths(org.id, files.map((m) => m.path));
      const made = files.map((m) => aiFile(m.path));
      const { data: video } = row.video_job_id && made.some((f) => !f.ai && f.video)
        ? await supabase.from("video_jobs").select("mode").eq("org_id", org.id).eq("id", row.video_job_id).maybeSingle()
        : { data: null };
      item = {
        id: row.id,
        madeWithAi: made.some((f) => f.ai) || video?.mode === "clips",
        title: row.title,
        caption: row.post_caption ?? "",
        blockedReason: blockedReason(row.status, row.approved_at, approvalRequired),
        media: files.map((m) => ({ kind: m.kind === "pdf" ? "pdf" : m.kind === "video" ? "video" : "image", url: urls[m.path] ?? null })),
      };
      place = (await loadPlanPlaces([row.plan_post_id])).get(row.plan_post_id ?? "") ?? null;
      brandId = row.brand_id;
      brandName = ctx.brands.find((b) => b.id === row.brand_id)?.name ?? org.name;
    }
  }

  let accounts: SocialAccount[] = [];
  if (brandId) {
    const { data } = await supabase.from("social_accounts").select("*").eq("org_id", org.id).eq("brand_id", brandId).order("created_at", { ascending: true });
    accounts = (data ?? []) as SocialAccount[];
  }

  return (
    <>
      <JourneyBar step="publish" />
      <PageHeader
        title="Compose &"
        serifWord="schedule"
        subtitle={item ? `Publish “${item.title ?? "this post"}” to your channels.` : "Write a post, check it against each channel, and send it on its way."}
      />
      <PlanLine place={place} />
      {missing || !brandId ? (
        <EmptyState
          title={missing ? "That content was not found" : "Add a brand first"}
          hint={missing ? "It may have been deleted, or it belongs to another workspace." : "Posts belong to a brand."}
          action={
            <Link href={missing ? "/publishing" : "/settings"} className="btn-primary inline-flex min-h-[40px] items-center rounded-xl px-4 text-xs">
              {missing ? "Back to Publishing" : "Go to settings"}
            </Link>
          }
        />
      ) : (
        <PostComposer
          key={`${item?.id ?? brandId}:${day ?? ""}`}
          day={day}
          plannedDay={place?.day ?? null}
          accounts={accounts}
          brandId={brandId}
          brandName={brandName}
          item={item}
          approvalRequired={approvalRequired}
          canSubmitForReview={reviewLevel >= 2}
          canSelfApprove={selfRes.data === true}
        />
      )}
    </>
  );
}
