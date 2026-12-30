import { notFound } from "next/navigation";
import { z } from "zod";
import type { Strategy } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { JourneyBar } from "@/components/journey/JourneyBar";
import { nextStep } from "@growth-os/shared";
import { loadJourney } from "@/lib/journey";
import { PageHeader } from "@/components/ui/PageHeader";
import { StrategyDetail } from "@/components/strategy/StrategyDetail";

export const dynamic = "force-dynamic";

export default async function StrategyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const ctx = await getAppContext();
  void loadJourney(); // for the bar at the top, read alongside the rest
  const { supabase, org } = ctx;

  const { data: strategy } = await supabase.from("strategies").select("*").eq("org_id", org.id).eq("id", id).maybeSingle();
  if (!strategy) notFound();
  const { data: pillars } = await supabase.from("brand_pillars").select("name, target_share_pct").eq("org_id", org.id).eq("brand_id", (strategy as Strategy).brand_id);

  // Only the approved plan of the brand that is open has its posts counted.
  const journey = await loadJourney();
  const progress = journey?.plan?.id === id ? journey.plan : null;
  const next = journey ? nextStep(journey, ctx.role, ctx.features) : null;

  return (
    <>
      <JourneyBar step="strategy" />
      <PageHeader title="Marketing" serifWord="strategy" />
      <StrategyDetail strategy={strategy as Strategy} progress={progress} guided={next !== null && next.href === progress?.next?.href} pillars={((pillars ?? []) as { name: string; target_share_pct: number }[]).map((p) => ({ name: p.name, target: p.target_share_pct }))} />
    </>
  );
}
