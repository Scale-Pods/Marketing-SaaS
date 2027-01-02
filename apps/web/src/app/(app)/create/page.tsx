import Link from "next/link";
import { PenLine, Plus } from "lucide-react";
import { DEFAULT_IMAGE_MODEL, imageModels } from "@growth-os/ai";
import { DEFAULT_ENGINE, DEFAULT_RESOLUTION, MAX_VARIANTS, agentsFor, canAsk, canOpenScreen, createAgent, createFormats, createSkill, videoCostModel } from "@growth-os/shared";
import type { CarouselJob, CreateDraft, StudioJob, VideoJob } from "@growth-os/db";
import { CreateBox } from "@/components/create/CreateBox";
import { ChatThread, type ChatItem } from "@/components/create/ChatThread";
import { CreateHistory } from "@/components/create/CreateHistory";
import { Remembered, type RememberedLesson } from "@/components/create/Remembered";
import { BackToPlan } from "@/components/journey/BackToPlan";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { loadCreateAis } from "@/lib/api/ai-options";
import { prices, studioPriceList } from "@/lib/api/studio-jobs";
import { getAppContext } from "@/lib/app-context";
import { loadCreateStarts, loadWantedStart } from "@/lib/create-starts";
import { loadJourney } from "@/lib/journey";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { thumbPath } from "@/lib/studio-thumb";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How many earlier chats the History panel lists, and how many of them show a small picture. */
const HISTORY = 200;
const THUMBS = 60;
/** The most posts shown in one conversation. */
const TURNS = 20;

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
  const history = brandId ? await loadHistory(brandId) : [];
  const agents = agentsFor(formats).map((a) => a.id);
  const writers = formats.length ? await loadCreateAis(supabase) : [];
  const boxProps = {
    brandId: brandId!,
    savedLooks: looks.map((l) => ({ key: l.style_key, label: l.label, ratio: l.default_ratio, madeOfWords: l.renders_text, example: null as string | null })),
    canDeleteLooks: canManageLooks,
    canAttach: ["edit", "full"].includes(levelOf("studio")),
    agents,
    writers,
  };

  /** The chats of this brand, newest first: one row for each conversation, however many posts it holds. */
  async function loadHistory(brand: string) {
    const { data } = await supabase
      .from("create_drafts")
      .select("id, thread_id, status, ask, title, pinned, ideas, picked, agent, created_at, updated_at, studio_job_id, carousel_job_id, video_job_id")
      .eq("org_id", org.id)
      .eq("brand_id", brand)
      .order("updated_at", { ascending: false })
      .limit(HISTORY);
    const chats = new Map<string, NonNullable<typeof data>>();
    for (const d of data ?? []) {
      const key = d.thread_id ?? d.id;
      chats.set(key, [...(chats.get(key) ?? []), d]);
    }
    const heads = [...chats.entries()].map(([thread, posts]) => ({ thread, latest: posts[0]!, root: posts.find((p) => p.id === thread) ?? posts.at(-1)!, media: posts.find((p) => p.studio_job_id || p.carousel_job_id || p.video_job_id) }));
    const shown = heads.slice(0, THUMBS);
    const ids = (key: "studio_job_id" | "carousel_job_id" | "video_job_id") => shown.flatMap((h) => h.media?.[key] ?? []);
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
    const signed = await signMediaPaths(org.id, [...thumbs.values()]);
    return heads.map((h) => {
      const idea = h.latest.picked === null ? undefined : (h.latest.ideas as CreateDraft["ideas"])[h.latest.picked];
      const path = thumbs.get(h.media?.video_job_id ?? h.media?.studio_job_id ?? h.media?.carousel_job_id ?? "");
      return {
        id: h.latest.id,
        thread: h.thread,
        title: h.root.title ?? idea?.title ?? h.root.ask,
        at: h.latest.updated_at,
        pinned: h.root.pinned,
        status: h.latest.status as CreateDraft["status"],
        agent: createAgent(h.latest.agent).label,
        thumb: path ? (signed[path] ?? null) : null,
      };
    });
  }

  const header = (
    <>
      <JourneyBar step="create" />
      <PageHeader
        title="Create"
        serifWord="a post"
        badge={brandId && brandId !== ctx.brand?.id ? <Badge tone="blue">For {brands.find((b) => b.id === brandId)?.name ?? "another brand"}</Badge> : undefined}
        subtitle={params.draft ? undefined : "Say what you want, pick one of three ideas, and keep going in the same chat."}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CreateHistory chats={history} current={params.draft ?? null} />
            {params.draft && (
              <Link href="/create" className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 !px-4 text-xs">
                <Plus className="h-4 w-4" /> New chat
              </Link>
            )}
          </div>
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
          <EmptyState icon={<PenLine className="h-5 w-5" />} title="That post was not found" hint="It may have been made in another workspace. Start a new one, or open one from “History”." />
        </>
      );
    }
    const thread = draft.thread_id ?? draft.id;
    const all = await supabase.from("create_drafts").select("*").eq("org_id", org.id).or(`id.eq.${thread},thread_id.eq.${thread}`).order("created_at").limit(TURNS);
    const posts = ((all.data ?? []) as CreateDraft[]).length ? (all.data as CreateDraft[]) : [draft];
    const some = <K extends "studio_job_id" | "carousel_job_id" | "video_job_id" | "plan_post_id">(key: K) => posts.flatMap((p) => p[key] ?? []);
    const [videoRes, studioRes, carouselRes, planRes] = await Promise.all([
      some("video_job_id").length ? supabase.from("video_jobs").select("*").eq("org_id", org.id).in("id", some("video_job_id")) : null,
      some("studio_job_id").length ? supabase.from("studio_jobs").select("*").eq("org_id", org.id).in("id", some("studio_job_id")) : null,
      some("carousel_job_id").length ? supabase.from("carousel_jobs").select("*").eq("org_id", org.id).in("id", some("carousel_job_id")) : null,
      some("plan_post_id").length ? supabase.from("plan_posts").select("id, strategy_id").eq("org_id", org.id).in("id", some("plan_post_id")) : null,
    ]);
    const videos = new Map((videoRes?.data ?? []).map((v) => [v.id, { ...v, estimated_usd: Number(v.estimated_usd), cost_usd: Number(v.cost_usd) } as VideoJob]));
    const studio = new Map(((studioRes?.data ?? []) as StudioJob[]).map((j) => [j.id, j]));
    const carousels = new Map(((carouselRes?.data ?? []) as CarouselJob[]).map((c) => [c.id, c]));
    // What was typed to change a finished post is kept with the job that did it.
    const changed = [...studio.keys(), ...carousels.keys()];
    const changeJobs = changed.length
      ? ((await supabase.from("jobs").select("id, status, error_message, input_ref, created_at").eq("org_id", org.id).in("kind", ["studio.revise", "studio.generate", "carousel.revise"]).not("input_ref->change", "is", null).order("created_at").limit(100)).data ?? [])
      : [];
    const changesOf = (rowId: string | null | undefined) =>
      changeJobs.flatMap((j) => {
        const ref = (j.input_ref ?? {}) as { studio_job_id?: string; carousel_job_id?: string; change?: { note?: string } };
        return rowId && (ref.studio_job_id === rowId || ref.carousel_job_id === rowId) && ref.change?.note ? [{ id: j.id, note: ref.change.note, failed: j.status === "failed" ? (j.error_message ?? "That change could not be made.") : null }] : [];
      });

    // The price of a second of film, so the price of a video is shown before anything is spent.
    const videoRate = posts.some((p) => p.ideas.some((i) => i.format === "video")) ? await prices().get(videoCostModel(DEFAULT_ENGINE, DEFAULT_RESOLUTION)).then((r) => r.usdPerUnit, () => null) : null;
    const balance = (await supabase.from("credit_balance").select("balance").eq("org_id", org.id).maybeSingle()).data?.balance ?? 0;
    // What a picture costs with each model in each shape, shown before anything is spent.
    const priced = posts.some((p) => p.ideas.some((i) => i.format === "picture")) ? await Promise.all(imageModels().map(async (m) => [m.id, await studioPriceList(m.id, MAX_VARIANTS)] as const)) : [];
    const signedUrls = await signMediaPaths(org.id, [
      ...posts.map((p) => p.file_path),
      ...[...videos.values()].flatMap((v) => [v.outputs?.video_path, v.outputs?.thumb_path]),
      ...[...studio.values()].flatMap(picturePaths),
      ...[...carousels.values()].flatMap(slidePaths),
    ]);
    const items: ChatItem[] = posts.map((p, n) => {
      const before = posts[n - 1];
      // another idea of the same request does not say the request again, unless a file was added to it
      const same = before?.ask === p.ask;
      const row = p.studio_job_id ?? p.carousel_job_id;
      return {
        draft: p,
        studioJob: p.studio_job_id ? (studio.get(p.studio_job_id) ?? null) : null,
        carousel: p.carousel_job_id ? (carousels.get(p.carousel_job_id) ?? null) : null,
        video: p.video_job_id ? (videos.get(p.video_job_id) ?? null) : null,
        strategyId: (planRes?.data ?? []).find((x) => x.id === p.plan_post_id)?.strategy_id,
        turn: {
          showAsk: !same || before?.file_path !== p.file_path,
          notes: same ? p.notes.slice(before!.notes.length) : p.notes,
          changes: changesOf(row),
          skill: createSkill(p.skill)?.label ?? null,
          agent: createAgent(p.agent).label,
          last: n === posts.length - 1,
        },
      };
    });

    return (
      <>
        {header}
        <ChatThread
          key={thread}
          items={items}
          shared={{
            videoRate,
            balance,
            signedUrls,
            formats,
            pictures: { models: imageModels(), defaultModel: DEFAULT_IMAGE_MODEL, credits: Object.fromEntries(priced) },
            savedLooks: looks.map((l) => ({ key: l.style_key, label: l.label, ratio: l.default_ratio, madeOfWords: l.renders_text, example: null })),
            canSaveLook: canManageLooks,
          }}
          box={formats.length ? { ...boxProps, platforms: draft.platforms } : null}
        />
      </>
    );
  }

  const [starts, lessonsRes] = await Promise.all([
    loadCreateStarts(brandId, canOpen),
    supabase.from("brand_lessons").select("id, lesson, source").eq("org_id", org.id).eq("brand_id", brandId).order("updated_at", { ascending: false }).limit(25),
  ]);
  const exampleUrls = await signMediaPaths(org.id, looks.map((l) => l.example_path));
  const latest = await supabase.from("create_drafts").select("platforms").eq("org_id", org.id).eq("brand_id", brandId).order("created_at", { ascending: false }).limit(1).maybeSingle();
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
          {...boxProps}
          starts={starts}
          chosen={wanted}
          platforms={latest.data?.platforms ?? ["instagram"]}
          savedLooks={looks.map((l) => ({ key: l.style_key, label: l.label, ratio: l.default_ratio, madeOfWords: l.renders_text, example: l.example_path ? (exampleUrls[l.example_path] ?? null) : null }))}
          canAsk={canAsk(role)}
        />
      )}
      <Remembered brandId={brandId} lessons={(lessonsRes.data ?? []) as RememberedLesson[]} canEdit={formats.length > 0} />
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
