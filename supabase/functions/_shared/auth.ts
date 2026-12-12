import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export type BrandAccessMode = "manage" | "publish";

export type BrandAccessResult =
  | { ok: true; orgId: string; role: string }
  | { ok: false; status: number; error: string };

/**
 * Verify that the authenticated user belongs to the brand's active organization
 * and holds the required permission:
 * - "manage" (connect / disconnect): active owner or admin
 * - "publish" (publish-post): active owner/admin, or member with publishing feature_level >= 2
 */
export async function requireBrandAccess(
  admin: SupabaseClient,
  userClient: SupabaseClient,
  userId: string,
  brandId: string,
  mode: BrandAccessMode,
): Promise<BrandAccessResult> {
  const { data: brand, error: brandErr } = await admin
    .from("brands")
    .select("id, org_id")
    .eq("id", brandId)
    .maybeSingle();

  if (brandErr || !brand) {
    return { ok: false, status: 404, error: "Brand not found" };
  }

  const { data: membership, error: memErr } = await admin
    .from("memberships")
    .select("role, status")
    .eq("org_id", brand.org_id)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (memErr || !membership) {
    return { ok: false, status: 403, error: "You do not have access to this brand" };
  }

  const { data: org } = await admin
    .from("organizations")
    .select("status")
    .eq("id", brand.org_id)
    .maybeSingle();

  const orgAllowed =
    org?.status === "active" ||
    (org?.status === "suspended" && membership.role === "owner");
  if (!orgAllowed) {
    return { ok: false, status: 403, error: "This workspace is not active" };
  }

  const isAdmin = membership.role === "owner" || membership.role === "admin";
  if (mode === "manage") {
    if (!isAdmin) {
      return {
        ok: false,
        status: 403,
        error: "Only workspace owners and admins can manage channels",
      };
    }
    return { ok: true, orgId: brand.org_id, role: membership.role };
  }

  if (isAdmin) {
    return { ok: true, orgId: brand.org_id, role: membership.role };
  }

  const { data: level, error: levelErr } = await userClient.rpc(
    "my_feature_level",
    { p_org: brand.org_id, p_feature: "publishing" },
  );

  if (levelErr || typeof level !== "number" || level < 2) {
    return {
      ok: false,
      status: 403,
      error: "You do not have permission to publish for this brand",
    };
  }

  return { ok: true, orgId: brand.org_id, role: membership.role };
}
