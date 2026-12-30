import { getAppContext } from "@/lib/app-context";
import { pickPlanned } from "@/lib/planned-post";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { PageHeader } from "@/components/ui/PageHeader";
import { CarouselView } from "@/components/carousel/CarouselView";
import type {
  CarouselJob,
  Strategy,
  TrendSignal,
} from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function CarouselStudioPage({ searchParams }: { searchParams: Promise<{ job?: string; strategy?: string; item?: string }> }) {
  const params = await searchParams;
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brand, brands } = ctx;

  const [carouselsRes, strategiesRes, signalsRes] = await Promise.all([
    supabase
      .from("carousel_jobs")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("strategies")
      .select("*")
      .eq("org_id", org.id)
      .in("status", ["completed", "approved"])
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("trend_signals")
      .select("*")
      .eq("org_id", org.id)
      .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .order("relevance_score", { ascending: false })
      .limit(150),
  ]);

  const carousels = (carouselsRes.data ?? []) as CarouselJob[];
  const strategies = (strategiesRes.data ?? []) as Strategy[];
  const strategiesByBrand: Record<string, Strategy[]> = {};
  for (const s of strategies) {
    if (!strategiesByBrand[s.brand_id]) strategiesByBrand[s.brand_id] = [];
    strategiesByBrand[s.brand_id]!.push(s);
  }

  const signalsByBrand: Record<string, TrendSignal[]> = {};
  for (const sig of (signalsRes.data ?? []) as TrendSignal[]) (signalsByBrand[sig.brand_id] ??= []).push(sig);

  const pathsToSign: (string | null | undefined)[] = [];
  for (const c of carousels) {
    if (c.outputs?.pdf_path) pathsToSign.push(c.outputs.pdf_path);
    for (const sl of c.outputs?.slides ?? []) {
      pathsToSign.push(sl.thumb_path, sl.png_path, sl.mp4_path);
    }
  }
  const signedUrls = await signMediaPaths(org.id, pathsToSign);

  return (
    <>
      <JourneyBar step="create" />
      <PageHeader
        title="Carousel"
        serifWord="studio"
        subtitle="Topic in, branded carousel out. Draft the slides, review them, then render them as images, a PDF or videos."
      />
      <CarouselView
        key={[params.job, params.strategy, params.item].join()}
        initialJobId={params.job ?? null}
        initialPlanned={pickPlanned(strategies, params.strategy, params.item)}
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        carousels={carousels}
        signalsByBrand={signalsByBrand}
        strategiesByBrand={strategiesByBrand}
        signedUrls={signedUrls}
        canDelete={(ctx.role === "owner" || ctx.role === "admin") && ["edit", "full"].includes(ctx.features.find((f) => f.feature === "carousel_studio")?.level ?? "none")}
      />
    </>
  );
}
