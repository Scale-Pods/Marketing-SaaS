import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { DEFAULT_IMAGE_MODEL, imageModels } from "@growth-os/ai";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { StudioView } from "@/components/studio/StudioView";
import type {
  Strategy,
  StudioJob,
  TrendRun,
  TrendSignal,
} from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string; signal?: string; strategy?: string; item?: string }>;
}) {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;
  const resolvedParams = await searchParams;

  const [jobsRes, strategiesRes, runsRes] = await Promise.all([
    supabase
      .from("studio_jobs")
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

  const studioJobs = (jobsRes.data ?? []) as StudioJob[];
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

  // "Create Post" on the Trends screen opens this page with one trend chosen. It may be from an older scan than the
  // latest, so it is read by its id (row-level security still limits it to this workspace) and added to the list.
  const wanted = resolvedParams.signal && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resolvedParams.signal) ? resolvedParams.signal : null;
  let initialSignal: TrendSignal | null = null;
  if (wanted) {
    const { data: one } = await supabase.from("trend_signals").select("*").eq("id", wanted).eq("org_id", org.id).maybeSingle();
    if (one) {
      initialSignal = one as TrendSignal;
      const list = (signalsByBrand[initialSignal.brand_id] ??= []);
      if (!list.some((s) => s.id === wanted)) list.unshift(initialSignal);
    }
  }

  // "Create post" on the Strategy screen: open the form on that planned post. Only a strategy of this workspace that is
  // already in the list above can be picked.
  const plannedStrategy = Object.values(strategiesByBrand).flat().find((s) => s.id === resolvedParams.strategy) ?? null;
  const plannedIndex = Number(resolvedParams.item ?? 0);
  const initialPlanned =
    plannedStrategy && Number.isInteger(plannedIndex) && plannedStrategy.content_calendar?.[plannedIndex]
      ? { strategyId: plannedStrategy.id, index: plannedIndex, brandId: plannedStrategy.brand_id }
      : null;

  const mediaPaths: (string | null | undefined)[] = [];
  for (const job of studioJobs) {
    for (const out of job.outputs ?? []) {
      mediaPaths.push(out.path, out.thumb_path);
    }
    for (const slide of job.slides ?? []) {
      if (slide.output) {
        mediaPaths.push(slide.output.path, slide.output.thumb_path);
      }
    }
  }
  const signedUrls = await signMediaPaths(org.id, mediaPaths);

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
        title="AI"
        serifWord="studio"
        subtitle="Write branded post briefs, edit prompts or carousel slides, and generate images with transparent credit pricing."
      />
      <StudioView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        initialJobId={resolvedParams.job ?? null}
        initialSignalId={initialSignal?.id ?? null}
        initialSignalBrandId={initialSignal?.brand_id ?? null}
        initialPlanned={initialPlanned}
        studioJobs={studioJobs}
        signalsByBrand={signalsByBrand}
        strategiesByBrand={strategiesByBrand}
        signedUrls={signedUrls}
        models={imageModels()}
        defaultModel={DEFAULT_IMAGE_MODEL}
      />
    </AppShell>
  );
}
