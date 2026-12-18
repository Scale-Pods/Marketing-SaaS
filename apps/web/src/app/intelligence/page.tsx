import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { IntelligenceView } from "@/components/intelligence/IntelligenceView";
import type { IntelligenceReport } from "@growth-os/db";
import { SOCIAL_PROFILE_LABELS, SOCIAL_PROFILE_PLATFORMS, estimateIntelligenceCredits, readablePlatforms } from "@growth-os/shared";

export const dynamic = "force-dynamic";

export default async function IntelligencePage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const { data } = await supabase
    .from("intelligence_reports")
    .select("*")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const reports = (data ?? []) as IntelligenceReport[];

  const { data: profiles } = await supabase.from("brand_profiles").select("brand_id, social_urls").eq("org_id", org.id);
  const plans = Object.fromEntries(
    brands.map((b) => {
      const urls = (profiles?.find((p) => p.brand_id === b.id)?.social_urls ?? {}) as Record<string, string>;
      const readable = readablePlatforms(urls);
      return [
        b.id,
        {
          credits: estimateIntelligenceCredits(urls),
          reads: readable.map((p) => SOCIAL_PROFILE_LABELS[p]),
          missing: SOCIAL_PROFILE_PLATFORMS.filter((p) => !readable.includes(p)).map((p) => SOCIAL_PROFILE_LABELS[p]),
        },
      ];
    }),
  );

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
    </AppShell>
  );
}
