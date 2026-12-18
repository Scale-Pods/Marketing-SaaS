import { notFound } from "next/navigation";
import { z } from "zod";
import type { Strategy } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { StrategyDetail } from "@/components/strategy/StrategyDetail";

export const dynamic = "force-dynamic";

export default async function StrategyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const { data: strategy } = await supabase.from("strategies").select("*").eq("org_id", org.id).eq("id", id).maybeSingle();
  if (!strategy) notFound();
  const { data: pillars } = await supabase.from("brand_pillars").select("name, target_share_pct").eq("org_id", org.id).eq("brand_id", (strategy as Strategy).brand_id);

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
      <PageHeader title="Marketing" serifWord="strategy" />
      <StrategyDetail strategy={strategy as Strategy} pillars={((pillars ?? []) as { name: string; target_share_pct: number }[]).map((p) => ({ name: p.name, target: p.target_share_pct }))} />
    </AppShell>
  );
}
