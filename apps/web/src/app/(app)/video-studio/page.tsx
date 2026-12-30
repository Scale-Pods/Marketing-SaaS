import { getAppContext } from "@/lib/app-context";
import { pickPlanned } from "@/lib/planned-post";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { PageHeader } from "@/components/ui/PageHeader";
import { VideoStudioView } from "@/components/video/VideoStudioView";
import type { CarouselJob, Strategy, TrendSignal, VideoJob } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function VideoStudioPage({ searchParams }: { searchParams: Promise<{ job?: string; strategy?: string; item?: string }> }) {
  const params = await searchParams;
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brand, brands } = ctx;

  const [videosRes, carouselsRes, signalsRes, strategiesRes] = await Promise.all([
    supabase.from("video_jobs").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(40),
    // Motion videos are made from a finished outline: any carousel whose slides are written.
    supabase
      .from("carousel_jobs")
      .select("id, brand_id, topic, platform, aspect_ratio, slide_count, status, created_at")
      .eq("org_id", org.id)
      .in("status", ["draft_ready", "done"])
      .order("created_at", { ascending: false })
      .limit(30),
    // A new video can start from a live trend or a planned post: either one fills in the topic.
    supabase
      .from("trend_signals")
      .select("*")
      .eq("org_id", org.id)
      .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .order("relevance_score", { ascending: false })
      .limit(100),
    supabase.from("strategies").select("*").eq("org_id", org.id).in("status", ["completed", "approved"]).order("created_at", { ascending: false }).limit(20),
  ]);

  const videos = ((videosRes.data ?? []) as VideoJob[]).map((v) => ({
    ...v,
    estimated_usd: Number(v.estimated_usd),
    cost_usd: Number(v.cost_usd),
  }));
  const carousels = (carouselsRes.data ?? []) as Pick<CarouselJob, "id" | "brand_id" | "topic" | "platform" | "aspect_ratio" | "slide_count" | "status" | "created_at">[];

  const pathsToSign: (string | null | undefined)[] = [];
  for (const v of videos) pathsToSign.push(v.outputs?.video_path, v.outputs?.thumb_path);
  const signedUrls = await signMediaPaths(org.id, pathsToSign);

  const level = ctx.features.find((f) => f.feature === "video_studio")?.level ?? "none";

  return (
    <>
      <JourneyBar step="create" />
      <PageHeader
        title="Video"
        serifWord="studio"
        subtitle="Write a storyboard, add a voiceover and music, then make a video from AI clips or from your carousel slides."
      />
      <VideoStudioView
        key={[params.job, params.strategy, params.item].join()}
        initialJobId={params.job ?? null}
        initialPlanned={pickPlanned((strategiesRes.data ?? []) as Strategy[], params.strategy, params.item)}
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        videos={videos}
        carousels={carousels}
        signals={(signalsRes.data ?? []) as TrendSignal[]}
        strategies={(strategiesRes.data ?? []) as Strategy[]}
        signedUrls={signedUrls}
        access={level === "full" ? "full" : level === "edit" ? "edit" : "view"}
        canDelete={(ctx.role === "owner" || ctx.role === "admin") && (level === "edit" || level === "full")}
      />
    </>
  );
}
