import { getAppContext } from "@/lib/app-context";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { loadJourney } from "@/lib/journey";
import { loadAiOptions } from "@/lib/api/ai-options";
import { PageHeader } from "@/components/ui/PageHeader";
import { IntelligenceView } from "@/components/intelligence/IntelligenceView";
import type { IntelligenceReport } from "@growth-os/db";
import { SOCIAL_PROFILE_LABELS, SOCIAL_PROFILE_PLATFORMS, readablePlatforms, reportExtras } from "@growth-os/shared";

export const dynamic = "force-dynamic";

export default async function IntelligencePage() {
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org, brand, brands } = ctx;

  const { data } = await supabase
    .from("intelligence_reports")
    .select("*")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const reports = (data ?? []) as IntelligenceReport[];

  const { data: profiles } = await supabase.from("brand_profiles").select("brand_id, social_urls").eq("org_id", org.id);
  const urlsOf = (brandId: string) => (profiles?.find((p) => p.brand_id === brandId)?.social_urls ?? {}) as Record<string, string>;
  const options = await loadAiOptions(supabase, "report", brands.map((b) => reportExtras(urlsOf(b.id))));
  const plans = Object.fromEntries(
    brands.map((b, i) => {
      const urls = urlsOf(b.id);
      const readable = readablePlatforms(urls);
      return [
        b.id,
        {
          ai: options[i]!,
          reads: readable.map((p) => SOCIAL_PROFILE_LABELS[p]),
          missing: SOCIAL_PROFILE_PLATFORMS.filter((p) => !readable.includes(p)).map((p) => SOCIAL_PROFILE_LABELS[p]),
        },
      ];
    }),
  );

  return (
    <>
      <JourneyBar step="intelligence" />
      <PageHeader
        title="Business"
        serifWord="intelligence"
        subtitle="Deep research across your website, social channels, competitors, SEO, and audience."
      />
      <IntelligenceView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        reports={reports}
        plans={plans}
      />
    </>
  );
}
