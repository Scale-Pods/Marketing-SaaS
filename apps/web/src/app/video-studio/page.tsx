import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { VideoStudioView } from "@/components/video/VideoStudioView";
import type { CarouselJob, VideoJob } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function VideoStudioPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const [videosRes, carouselsRes] = await Promise.all([
    supabase.from("video_jobs").select("*").eq("org_id", org.id).order("created_at", { ascending: false }).limit(40),
    // Motion videos are made from a finished outline: any carousel whose slides are written.
    supabase
      .from("carousel_jobs")
      .select("id, brand_id, topic, platform, aspect_ratio, slide_count, status, created_at")
      .eq("org_id", org.id)
      .in("status", ["draft_ready", "done"])
      .order("created_at", { ascending: false })
      .limit(30),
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
        title="Video"
        serifWord="studio"
        subtitle="Write a storyboard, add a voiceover and music, then make a video from AI clips or from your carousel slides."
      />
      <VideoStudioView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        videos={videos}
        carousels={carousels}
        signedUrls={signedUrls}
        access={level === "full" ? "full" : level === "edit" ? "edit" : "view"}
      />
    </AppShell>
  );
}
