import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { LeadsView } from "@/components/leads/LeadsView";
import type { ScheduledPost, SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function LeadsPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const [postsRes, accountsRes] = await Promise.all([
    supabase
      .from("scheduled_posts")
      .select("*")
      .eq("org_id", org.id)
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(50),
    supabase
      .from("social_accounts")
      .select("brand_id, status")
      .eq("org_id", org.id)
      .eq("status", "needs_reconnect"),
  ]);

  const publishedPosts = (postsRes.data ?? []) as ScheduledPost[];
  const reconnectBrandIds = Array.from(
    new Set(
      ((accountsRes.data ?? []) as Pick<SocialAccount, "brand_id" | "status">[]).map(
        (a) => a.brand_id,
      ),
    ),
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
        title="Captured"
        serifWord="leads"
        subtitle="Track commenters matched by your automation rules, retry failed DMs, and export leads."
      />
      <LeadsView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        publishedPosts={publishedPosts}
        reconnectBrandIds={reconnectBrandIds}
      />
    </AppShell>
  );
}
