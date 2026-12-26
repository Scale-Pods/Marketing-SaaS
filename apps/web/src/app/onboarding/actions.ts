"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, normalizeWebsite } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { withOrgAction, type ActionResult } from "@/lib/api/with-org";

const SETUP = { feature: "brand", level: "edit" } as const;

const business = z
  .object({
    brandId: z.string().uuid(),
    name: z.string().trim().min(1, "Please type the business name.").max(120),
    website: z.string().max(500),
    sells: z.string().trim().max(3000),
    buyers: z.string().trim().max(3000),
  })
  .strict();

const save = withOrgAction({ ...SETUP, input: business }, async (ctx, i) => {
  const website = normalizeWebsite(i.website);
  if (website === undefined) throw new AppError("VALIDATION_ERROR", "That website address does not look right. Try something like acme.com, or leave it empty.", 400);

  const { data: brand } = await ctx.supabase.from("brands").select("id, org_id").eq("id", i.brandId).eq("org_id", ctx.orgId).maybeSingle();
  if (!brand) throw new AppError("NOT_FOUND", "Brand not found in this workspace.", 404);

  const { error: nameError } = await ctx.supabase.from("brands").update({ name: i.name, updated_at: new Date().toISOString() }).eq("id", brand.id).eq("org_id", ctx.orgId);
  if (nameError) throw new AppError("INTERNAL_ERROR", "Could not save the business name.", 500, nameError.message);

  // Only what was typed is written: an empty box here must never wipe what the Business screen already holds.
  const typed = {
    ...(website ? { website_url: website } : {}),
    ...(i.sells ? { products_services: i.sells } : {}),
    ...(i.buyers ? { target_audience: i.buyers } : {}),
  };
  if (Object.keys(typed).length > 0) {
    const { error } = await ctx.supabase
      .from("brand_profiles")
      .upsert({ org_id: brand.org_id, brand_id: brand.id, ...typed, updated_at: new Date().toISOString() }, { onConflict: "brand_id" });
    if (error) throw new AppError("INTERNAL_ERROR", "Could not save your business details.", 500, error.message);
  }
  revalidatePath("/", "layout");
  return {};
});

const finish = withOrgAction(SETUP, async (ctx) => {
  const state = { step: 2, completed: true };
  const { error } = await ctx.supabase
    .from("organizations")
    .update({ onboarding_state: state as unknown as Json, updated_at: new Date().toISOString() })
    .eq("id", ctx.orgId);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not finish setting up.", 500, error.message);
  revalidatePath("/", "layout");
  return {};
});

export async function saveSetupBusiness(input: z.infer<typeof business>): Promise<ActionResult<object>> {
  return save(input);
}

export async function finishSetup(): Promise<ActionResult<object>> {
  return finish();
}
