"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";

const words = (max: number) => z.string().trim().min(1).max(max).optional();

/** The parts of the business profile that decide what the AI writes. */
const details = z
  .object({
    name: words(120),
    tagline: words(300),
    industry: words(120),
    description: words(3000),
    products_services: words(3000),
    target_audience: words(3000),
    goals: words(3000),
    brand_voice_summary: words(1000),
    website_url: z.string().trim().url().max(500).refine((u) => /^https?:\/\//i.test(u), "must be a web address").optional(),
  })
  .strict();
export type BusinessDetails = z.infer<typeof details>;

/** Changes only what is given. Everything else on the profile stays as it is. */
export const saveBusinessDetailsAction = withOrgAction({ feature: "brand", level: "edit", input: z.object({ brandId: z.string().uuid(), details }).strict() }, async (ctx, i) => {
  const { name, ...profile } = i.details;
  // RLS: only a brand of the caller's own workspace is visible here.
  const { data: brand } = await ctx.supabase.from("brands").select("id").eq("org_id", ctx.orgId).eq("id", i.brandId).maybeSingle();
  if (!brand) throw new AppError("NOT_FOUND", "That brand was not found.", 404);
  const now = new Date().toISOString();
  if (name) {
    const { error } = await ctx.supabase.from("brands").update({ name, updated_at: now }).eq("id", brand.id).eq("org_id", ctx.orgId);
    if (error) throw new AppError("INTERNAL_ERROR", "Could not save the business name.", 500, error.message);
  }
  if (Object.keys(profile).length) {
    const { error } = await ctx.supabase.from("brand_profiles").upsert({ org_id: ctx.orgId, brand_id: brand.id, ...profile, updated_at: now }, { onConflict: "brand_id" });
    if (error) {
      ctx.log.error("could not save the business details", { error: error.message });
      throw new AppError("INTERNAL_ERROR", "Could not save the business details. Please try again.", 500);
    }
  }
  revalidatePath("/clients");
  revalidatePath("/dashboard");
  return { saved: Object.keys(i.details).length };
});
