import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { CarouselView } from "@/components/carousel/CarouselView";
import type {
  CarouselJob,
  Strategy,
  TrendRun,
  TrendSignal,
} from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function CarouselStudioPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const [carouselsRes, strategiesRes, runsRes] = await Promise.all([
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
      .from("trend_runs")
      .select("id, brand_id, created_at")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  const carousels = (carouselsRes.data ?? []) as CarouselJob[];
  const strategies = (strategiesRes.data ?? []) as Strategy[];
  const runs = (runsRes.data ?? []) as Pick<
    TrendRun,
    "id" | "brand_id" | "created_at"
  >[];

  const strategiesByBrand: Record<string, Strategy[]> = {};
  for (const s of strategies) {
    if (!strategiesByBrand[s.brand_id]) strategiesByBrand[s.brand_id] = [];
    strategiesByBrand[s.brand_id]!.push(s);
  }

  const latestRunByBrand = new Map<string, string>();
  for (const r of runs) {
    if (!latestRunByBrand.has(r.brand_id)) {
      latestRunByBrand.set(r.brand_id, r.id);
    }
  }

  const latestRunIds = Array.from(latestRunByBrand.values());
  const signalsByBrand: Record<string, TrendSignal[]> = {};

  if (latestRunIds.length > 0) {
    const { data: signalsData } = await supabase
      .from("trend_signals")
      .select("*")
      .eq("org_id", org.id)
      .in("run_id", latestRunIds)
      .order("relevance_score", { ascending: false });

    for (const sig of (signalsData ?? []) as TrendSignal[]) {
      if (!signalsByBrand[sig.brand_id]) signalsByBrand[sig.brand_id] = [];
      signalsByBrand[sig.brand_id]!.push(sig);
    }
  }

  const pathsToSign: (string | null | undefined)[] = [];
  for (const c of carousels) {
    if (c.outputs?.pdf_path) pathsToSign.push(c.outputs.pdf_path);
    for (const sl of c.outputs?.slides ?? []) {
      pathsToSign.push(sl.thumb_path, sl.png_path, sl.mp4_path);
    }
  }
  const signedUrls = await signMediaPaths(org.id, pathsToSign);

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
        title="Carousel"
        serifWord="studio"
        subtitle="Create branded, swipeable carousels with editable slide outlines, PDF export, and per-slide video."
      />
      <CarouselView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        carousels={carousels}
        signalsByBrand={signalsByBrand}
        strategiesByBrand={strategiesByBrand}
        signedUrls={signedUrls}
      />
    </AppShell>
  );
}
