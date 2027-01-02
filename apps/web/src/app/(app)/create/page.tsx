import Link from "next/link";
import { PenLine, Plus } from "lucide-react";
import { DEFAULT_IMAGE_MODEL, imageModels } from "@growth-os/ai";
import { DEFAULT_ENGINE, DEFAULT_RESOLUTION, MAX_VARIANTS, canOpenScreen, createFormats, isVideoFormat, videoCostModel } from "@growth-os/shared";
import type { CarouselJob, CreateDraft, StudioJob, VideoJob } from "@growth-os/db";
import { CreateBox } from "@/components/create/CreateBox";
import { CreateRecent, type RecentDraft } from "@/components/create/CreateRecent";
import { Remembered, type RememberedLesson } from "@/components/create/Remembered";
import { DraftView } from "@/components/create/DraftView";
import { BackToPlan } from "@/components/journey/BackToPlan";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { prices, studioPriceList } from "@/lib/api/studio-jobs";
import { getAppContext } from "@/lib/app-context";
import { loadCreateStarts, loadWantedStart } from "@/lib/create-starts";
import { loadJourney } from "@/lib/journey";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { thumbPath } from "@/lib/studio-thumb";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECENT = 12;

const picturePaths = (j: StudioJob) => (j.outputs ?? []).flatMap((o) => [o.path, o.thumb_path, ...Object.values(o.fits ?? {}).map((f) => f.path)]);
const slidePaths = (c: CarouselJob) => [c.outputs?.pdf_path, ...(c.outputs?.slides ?? []).flatMap((s) => [s.thumb_path, s.png_path, s.mp4_path])];

export default async function CreatePage({ searchParams }: { searchParams: Promise<{ draft?: string; planned?: string; signal?: string }> }) {
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brands, role, features } = ctx;
  const params = await searchParams;
  const levelOf = (feature: string) => features.find((f) => f.feature === feature)?.level ?? "none";
  const canOpen = (screen: string) => canOpenScreen(screen, role, features);
  const formats = createFormats((f) => levelOf(f) === "full");
  const canManageLooks = (role === "owner" || role === "admin") && ["edit", "full"].includes(levelOf("studio"));

  const [draftRes, wanted, looksRes] = await Promise.all([
    params.draft && UUID.test(params.draft) ? supabase.from("create_drafts").select("*").eq("id", params.draft).eq("org_id", org.id).maybeSingle() : null,
    loadWantedStart(params),
    supabase.from("style_presets").select("style_key, label, default_ratio, renders_text, example_path").eq("org_id", org.id).eq("enabled", true).order("created_at", { ascending: false }).limit(60),
  ]);
  const draft = (draftRes?.data ?? null) as CreateDraft | null;
  const brandId = draft?.brand_id ?? wanted?.brandId ?? ctx.brand?.id ?? brands[0]?.id ?? null;
  const looks = looksRes.data ?? [];

  const header = (
    <>
      <JourneyBar step="create" />
      <PageHeader
        title="Create"
        serifWord="a post"
        badge={brandId && brandId !== ctx.brand?.id ? <Badge tone="blue">For {brands.find((b) => b.id === brandId)?.name ?? "another brand"}</Badge> : undefined}
        subtitle="Say what you want, pick one of three ideas, and get a finished post for every platform."
        actions={
          params.draft ? (
            <Link href="/create" className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 !px-4 text-xs">
              <Plus className="h-4 w-4" /> New post
            </Link>
          ) : undefined
        }
      />
    </>
  );

  if (!brandId) {
    return (
      <>
        {header}
        <EmptyState icon={<PenLine className="h-5 w-5" />} title="Create a brand first" hint="Posts use your brand's voice, colours and logo. Add a brand on the Business screen, then come back." />
      </>
    );
  }

  if (params.draft) {
    if (!draft) {
      return (
        <>
          {header}
          <EmptyState icon={<PenLine className="h-5 w-5" />} title="That post was not found" hint="It may have been made in another workspace. Start a new one, or open one from “Recent”." />
        </>
      );
    }
    const [videoRes, studioRes, carouselRes, planRes] = await Promise.all([
      draft.video_job_id ? supabase.from("video_jobs").select("*").eq("id", draft.video_job_id).eq("org_id", org.id).maybeSingle() : null,
      draft.studio_job_id ? supabase.from("studio_jobs").select("*").eq("id", draft.studio_job_id).eq("org_id", org.id).maybeSingle() : null,
      draft.carousel_job_id ? supabase.from("carousel_jobs").select("*").eq("id", draft.carousel_job_id).eq("org_id", org.id).maybeSingle() : null,
      draft.plan_post_id ? supabase.from("plan_posts").select("strategy_id").eq("id", draft.plan_post_id).eq("org_id", org.id).maybeSingle() : null,
    ]);
    const video = videoRes?.data ? ({ ...videoRes.data, estimated_usd: Number(videoRes.data.estimated_usd), cost_usd: Number(videoRes.data.cost_usd) } as VideoJob) : null;
    // The price of a second of film, so the price of a video is shown before anything is spent.
    const videoRate = draft.ideas.some((i) => i.format === "video") ? await prices().get(videoCostModel(DEFAULT_ENGINE, DEFAULT_RESOLUTION)).then((r) => r.usdPerUnit, () => null) : null;
    const balance = (await supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle()).data?.balance ?? 0;
    const studioJob = (studioRes?.data ?? null) as StudioJob | null;
    const carousel = (carouselRes?.data ?? null) as CarouselJob | null;
    // What a picture costs with each model in each shape, shown before anything is spent.
    const priced = draft.ideas.some((i) => i.format === "picture") ? await Promise.all(imageModels().map(async (m) => [m.id, await studioPriceList(m.id, MAX_VARIANTS)] as const)) : [];
    const signedUrls = await signMediaPaths(org.id, [draft.file_path, video?.outputs?.video_path, video?.outputs?.thumb_path, ...(studioJob ? picturePaths(studioJob) : []), ...(carousel ? slidePaths(carousel) : [])]);
    return (
      <>
        {header}
        <DraftView
          // other ideas or another picked one start the cards afresh
          key={draft.id}
          draft={draft}
          strategyId={planRes?.data?.strategy_id}
          studioJob={studioJob}
          carousel={carousel}
          video={video}
          videoRate={videoRate}
          balance={balance}
          signedUrls={signedUrls}
          formats={formats}
          pictures={{ models: imageModels(), defaultModel: DEFAULT_IMAGE_MODEL, credits: Object.fromEntries(priced) }}
          savedLooks={looks.map((l) => ({ key: l.style_key, label: l.label, ratio: l.default_ratio, madeOfWords: l.renders_text, example: null }))}
          canSaveLook={canManageLooks}
        />
      </>
    );
  }

  const [starts, lessonsRes, recentRes] = await Promise.all([
    loadCreateStarts(brandId, canOpen),
    supabase.from("brand_lessons").select("id, lesson, source").eq("org_id", org.id).eq("brand_id", brandId).order("updated_at", { ascending: false }).limit(25),
    supabase.from("create_drafts").select("id, status, ask, ideas, picked, created_at, platforms, formats, studio_job_id, carousel_job_id, video_job_id").eq("org_id", org.id).eq("brand_id", brandId).order("created_at", { ascending: false }).limit(RECENT),
  ]);
  const recent = recentRes.data ?? [];
  const ids = (key: "studio_job_id" | "carousel_job_id" | "video_job_id") => recent.flatMap((d) => d[key] ?? []);
  const [videoRes, studioRes, carouselRes] = await Promise.all([
    ids("video_job_id").length ? supabase.from("video_jobs").select("id, outputs").eq("org_id", org.id).in("id", ids("video_job_id")) : null,
    ids("studio_job_id").length ? supabase.from("studio_jobs").select("id, outputs, slides").eq("org_id", org.id).in("id", ids("studio_job_id")) : null,
    ids("carousel_job_id").length ? supabase.from("carousel_jobs").select("id, outputs").eq("org_id", org.id).in("id", ids("carousel_job_id")) : null,
  ]);
  const thumbs = new Map<string, string | undefined>([
    ...(studioRes?.data ?? []).map((j) => [j.id, thumbPath(j as StudioJob)] as const),
    ...(carouselRes?.data ?? []).map((c) => [c.id, (c as CarouselJob).outputs?.slides?.[0]?.thumb_path] as const),
    ...(videoRes?.data ?? []).map((v) => [v.id, (v as VideoJob).outputs?.thumb_path] as const),
  ]);
  const signedUrls = await signMediaPaths(org.id, [...thumbs.values(), ...looks.map((l) => l.example_path)]);
  const recentDrafts: RecentDraft[] = recent.map((d) => {
    const path = thumbs.get(d.video_job_id ?? d.studio_job_id ?? d.carousel_job_id ?? "");
    return { ...d, thumb: path ? (signedUrls[path] ?? null) : null };
  });
  const studios = [
    { screen: "studio", href: "/studio", label: "AI Studio" },
    { screen: "carousel_studio", href: "/carousel-studio", label: "Carousel Studio" },
    { screen: "video_studio", href: "/video-studio", label: "Video Studio" },
  ].filter((s) => canOpen(s.screen));

  return (
    <>
      {header}
      <BackToPlan strategyId={wanted?.strategyId} />
      {formats.length === 0 ? (
        <EmptyState icon={<PenLine className="h-5 w-5" />} title="You can look, but not make posts" hint="Pictures need Full access to AI Studio, slides to Carousel Studio and videos to Video Studio. An admin can grant it in Team & access." />
      ) : (
        <CreateBox
          // another planned post or trend, opened from this same screen, starts the box again
          key={[brandId, params.planned, params.signal].join()}
          brandId={brandId}
          starts={starts}
          chosen={wanted}
          platforms={recent[0]?.platforms ?? ["instagram"]}
          canVideo={formats.some(isVideoFormat)}
          canPictures={formats.some((f) => !isVideoFormat(f))}
          savedLooks={looks.map((l) => ({ key: l.style_key, label: l.label, ratio: l.default_ratio, madeOfWords: l.renders_text, example: l.example_path ? (signedUrls[l.example_path] ?? null) : null }))}
          canDeleteLooks={canManageLooks}
          canAttach={["edit", "full"].includes(levelOf("studio"))}
        />
      )}
      <Remembered brandId={brandId} lessons={(lessonsRes.data ?? []) as RememberedLesson[]} canEdit={formats.length > 0} />
      <CreateRecent drafts={recentDrafts} />
      {studios.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Want to set everything yourself? Open{" "}
          {studios.map((s, i) => (
            <span key={s.href}>
              {i > 0 && (i === studios.length - 1 ? " or " : ", ")}
              <Link href={s.href} className="font-semibold text-primary hover:underline">
                {s.label}
              </Link>
            </span>
          ))}
          .
        </p>
      )}
    </>
  );
}
