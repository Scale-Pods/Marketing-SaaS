import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { requireMfaOrRedirect } from "@/lib/mfa";
import { AppShell } from "@/components/AppShell";
import { BrandManagementView } from "./BrandManagementView";
import type {
  Organization,
  Brand,
  OrgRole,
  BrandProfile,
  BrandKit,
  BrandVoice,
  BrandFact,
  Competitor,
  MediaAsset,
} from "@growth-os/db";

interface MembershipWithOrg {
  role: OrgRole;
  status: string;
  monthly_credit_cap: number | null;
  organization: Organization | null;
}

export default async function ClientsPage() {
  const supabase = await createClient();
  const cookieStore = await cookies();

  // 1. Verify authenticated user
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // 2. Fetch user profile
  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  // 3. Fetch active memberships
  const { data: rawMemberships } = await supabase
    .from("memberships")
    .select(`
      role,
      status,
      monthly_credit_cap,
      organization:organizations (
        id,
        name,
        slug,
        plan_id,
        status,
        trial_ends_at
      )
    `)
    .eq("user_id", user.id)
    .eq("status", "active");

  const memberships = (rawMemberships as unknown as MembershipWithOrg[]) || [];

  if (memberships.length === 0 || !memberships[0]?.organization) {
    redirect("/onboarding");
  }

  // Determine active organization
  const activeOrgIdCookie = cookieStore.get("active_org_id")?.value;
  const activeMembership =
    memberships.find((m) => m.organization?.id === activeOrgIdCookie) ||
    memberships[0];

  const activeOrg = activeMembership.organization!;
  const userRole = activeMembership.role;
  await requireMfaOrRedirect(supabase, userRole);

  // 4. Fetch brands for the active organization
  const { data: brandsData } = await supabase
    .from("brands")
    .select("*")
    .eq("org_id", activeOrg.id)
    .order("created_at", { ascending: true });

  const brands = brandsData || [];

  // If no brand exists for this workspace, create a default one
  let activeBrand: Brand;
  if (brands.length === 0) {
    const { data: newBrand } = await supabase
      .from("brands")
      .insert({
        org_id: activeOrg.id,
        name: activeOrg.name,
        status: "active",
      })
      .select()
      .single();

    if (newBrand) {
      activeBrand = newBrand as Brand;
      brands.push(activeBrand);
    } else {
      redirect("/onboarding");
    }
  } else {
    const activeBrandIdCookie = cookieStore.get("active_brand_id")?.value;
    activeBrand =
      brands.find((b) => b.id === activeBrandIdCookie) || brands[0];
  }

  // 5. Fetch feature permissions
  const { data: rawFeatures } = await supabase
    .from("feature_access")
    .select("feature, level")
    .eq("org_id", activeOrg.id)
    .eq("user_id", user.id);

  const features = rawFeatures || [];

  // Build clean organization switcher list
  const organizationList = memberships
    .filter((m) => m.organization !== null)
    .map((m) => ({
      organization: m.organization!,
      role: m.role,
    }));

  // 6. Fetch the brand's profile, kit, voice, competitors and uploaded assets
  const [
    { data: brandProfile },
    { data: brandKit },
    { data: brandVoice },
    { data: competitors },
    { data: assetRows },
    { data: kitRows },
    { data: facts, error: factsError },
  ] = await Promise.all([
    supabase
      .from("brand_profiles")
      .select("*")
      .eq("brand_id", activeBrand.id)
      .maybeSingle(),
    supabase
      .from("brand_kits")
      .select("*")
      .eq("brand_id", activeBrand.id)
      .maybeSingle(),
    supabase
      .from("brand_voice")
      .select("*")
      .eq("brand_id", activeBrand.id)
      .maybeSingle(),
    supabase
      .from("competitors")
      .select("*")
      .eq("brand_id", activeBrand.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("media_assets")
      .select("id, path, original_name, content_type, size_bytes, created_at")
      .eq("brand_id", activeBrand.id)
      .eq("kind", "brand-asset")
      .order("created_at", { ascending: false })
      .limit(60),
    supabase.from("brand_kits").select("brand_id, logo_url").eq("org_id", activeOrg.id),
    supabase.from("brand_facts").select("*").eq("brand_id", activeBrand.id).order("created_at", { ascending: true }),
  ]);
  // an empty list must not look like "no facts" when they could not be read
  if (factsError) throw new Error(`Could not load the approved facts: ${factsError.message}`);

  const brandLogos: Record<string, string> = {};
  for (const k of (kitRows ?? []) as { brand_id: string; logo_url: string | null }[]) {
    if (k.logo_url) brandLogos[k.brand_id] = k.logo_url;
  }

  const assets = ((assetRows ?? []) as Pick<MediaAsset, "id" | "path" | "original_name" | "content_type" | "size_bytes">[]).map((a) => ({
    id: a.id,
    path: a.path,
    name: a.original_name ?? null,
    contentType: a.content_type,
    size: a.size_bytes,
  }));

  return (
    <AppShell
      currentOrg={activeOrg}
      organizations={organizationList}
      currentBrand={activeBrand}
      brands={brands}
      profile={profile}
      userEmail={user.email}
      userRole={userRole}
      features={features}
    >
      <BrandManagementView
        currentOrg={activeOrg}
        currentBrand={activeBrand}
        brands={brands}
        profile={brandProfile as BrandProfile | null}
        kit={brandKit as BrandKit | null}
        voice={brandVoice as BrandVoice | null}
        facts={(facts ?? []) as BrandFact[]}
        competitors={(competitors as Competitor[]) || []}
        assets={assets}
        brandLogos={brandLogos}
        userRole={userRole}
      />
    </AppShell>
  );
}
