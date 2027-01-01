"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError, SOCIAL_PROFILE_PLATFORMS, normalizeWebsite, profileUrl, reportExtras, type AiOption } from "@growth-os/shared";
import type { Json } from "@growth-os/db";
import { withOrgAction, type ActionResult } from "@/lib/api/with-org";
import { loadAiOptions } from "@/lib/api/ai-options";

const SETUP = { feature: "brand", level: "edit" } as const;

const business = z
  .object({
    brandId: z.string().uuid(),
    name: z.string().trim().min(1, "Please type the business name.").max(120),
    website: z.string().max(500),
    about: z.string().trim().max(3000),
    sells: z.string().trim().max(3000),
    buyers: z.string().trim().max(3000),
    /** Found on the website, and not taken out by the person. */
    found: z
      .object({
        tagline: z.string().trim().max(300),
        industry: z.string().trim().max(120),
        voice: z.string().trim().max(1000),
        email: z.string().trim().max(200),
        phone: z.string().trim().max(50),
        social: z.record(z.enum(SOCIAL_PROFILE_PLATFORMS), z.string().max(300)),
      })
      .strict()
      .optional(),
  })
  .strict();

const save = withOrgAction({ ...SETUP, input: business }, async (ctx, i) => {
  const website = normalizeWebsite(i.website);
  if (website === undefined) throw new AppError("VALIDATION_ERROR", "That website address does not look right. Try something like acme.com, or leave it empty.", 400);

  const { data: brand } = await ctx.supabase.from("brands").select("id, org_id").eq("id", i.brandId).eq("org_id", ctx.orgId).maybeSingle();
  if (!brand) throw new AppError("NOT_FOUND", "Brand not found in this workspace.", 404);

  const { data: before, error: readError } = await ctx.supabase.from("brand_profiles").select("social_urls").eq("brand_id", brand.id).maybeSingle();
  if (readError) throw new AppError("INTERNAL_ERROR", "Could not save your business details.", 500, readError.message);
  const social = Object.fromEntries(
    SOCIAL_PROFILE_PLATFORMS.flatMap((p) => {
      const url = profileUrl(p, i.found?.social[p]);
      return url ? [[p, url]] : [];
    }),
  );
  const socialUrls = { ...((before?.social_urls ?? {}) as Record<string, string>), ...social };

  const { error: nameError } = await ctx.supabase.from("brands").update({ name: i.name, updated_at: new Date().toISOString() }).eq("id", brand.id).eq("org_id", ctx.orgId);
  if (nameError) throw new AppError("INTERNAL_ERROR", "Could not save the business name.", 500, nameError.message);

  // Only what was typed is written: an empty box here must never wipe what the Business screen already holds.
  const typed = {
    ...(website ? { website_url: website } : {}),
    ...(i.about ? { description: i.about } : {}),
    ...(i.sells ? { products_services: i.sells } : {}),
    ...(i.buyers ? { target_audience: i.buyers } : {}),
    ...(i.found?.tagline ? { tagline: i.found.tagline } : {}),
    ...(i.found?.industry ? { industry: i.found.industry } : {}),
    ...(i.found?.voice ? { brand_voice_summary: i.found.voice } : {}),
    ...(i.found?.email ? { contact_email: i.found.email } : {}),
    ...(i.found?.phone ? { contact_phone: i.found.phone } : {}),
    ...(Object.keys(social).length ? { social_urls: socialUrls } : {}),
  };
  if (Object.keys(typed).length > 0) {
    const { error } = await ctx.supabase
      .from("brand_profiles")
      .upsert({ org_id: brand.org_id, brand_id: brand.id, ...typed, updated_at: new Date().toISOString() }, { onConflict: "brand_id" });
    if (error) throw new AppError("INTERNAL_ERROR", "Could not save your business details.", 500, error.message);
  }
  revalidatePath("/", "layout");
  // The next step is the first report, and its price depends on the pages that were just saved.
  return { ai: (await loadAiOptions(ctx.supabase, "report", [reportExtras(socialUrls)]))[0]! };
});

const finish = withOrgAction(SETUP, async (ctx) => {
  const state = { step: 3, completed: true };
  const { error } = await ctx.supabase
    .from("organizations")
    .update({ onboarding_state: state as unknown as Json, updated_at: new Date().toISOString() })
    .eq("id", ctx.orgId);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not finish setting up.", 500, error.message);
  revalidatePath("/", "layout");
  return {};
});

export async function saveSetupBusiness(input: z.infer<typeof business>): Promise<ActionResult<{ ai: AiOption[] }>> {
  return save(input);
}

export async function finishSetup(): Promise<ActionResult<object>> {
  return finish();
}
