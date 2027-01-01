"use server";

import { z } from "zod";
import { AppError, ESTIMATED_CREDITS, normalizeWebsite } from "@growth-os/shared";
import { withOrgAction } from "@/lib/api/with-org";
import { createJob } from "@/lib/api/jobs";
import { assertBalance } from "@/lib/api/studio-jobs";

/**
 * Start reading a website into the business profile. Nothing is saved on the profile: what was found stays on the job
 * until the person has looked at it.
 */
export const readWebsiteAction = withOrgAction({ feature: "brand", level: "edit", input: z.object({ brandId: z.string().uuid(), website: z.string().max(500) }).strict() }, async (ctx, i) => {
  const website = normalizeWebsite(i.website);
  if (!website) throw new AppError("VALIDATION_ERROR", "Type your website address first, for example acme.com.", 400);
  // RLS: only a brand of the caller's own workspace is visible here.
  const { data: brand, error } = await ctx.supabase.from("brands").select("id").eq("org_id", ctx.orgId).eq("id", i.brandId).maybeSingle();
  if (error) throw new AppError("INTERNAL_ERROR", "Could not start reading the website. Please try again.", 500, error.message);
  if (!brand) throw new AppError("NOT_FOUND", "That brand was not found.", 404);

  const { data: running } = await ctx.supabase.from("jobs").select("id").eq("org_id", ctx.orgId).eq("brand_id", brand.id).eq("kind", "brand.website").in("status", ["queued", "running"]).limit(1);
  if (running?.[0]) return { jobId: running[0].id };

  await assertBalance(ctx, ESTIMATED_CREDITS["brand.website"] ?? 1);
  return createJob(ctx, { kind: "brand.website", brandId: brand.id, input: { website } });
});
