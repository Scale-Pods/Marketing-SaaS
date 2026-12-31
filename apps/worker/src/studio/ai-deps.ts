import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@growth-os/shared";
import { getModel, googleImageProvider, openAiImageProvider, type ImageDeps, type ImageProvider, type ModelInfo } from "@growth-os/ai";
import { buildGatewayDeps } from "../research/ai-deps";

/**
 * Image generation wired to the real ledger, usage table and price table.
 * A missing provider key refuses the job before any credits are reserved.
 * STUDIO_IMAGE_QUALITY (low, medium, high) applies to OpenAI only. OpenAI charges by what it reports using;
 * the ai_cost_table price is the estimate (and the most a customer can be charged) at medium.
 */
export function buildImageDeps(db: SupabaseClient, env: { OPENAI_API_KEY?: string; GOOGLE_AI_API_KEY?: string; STUDIO_IMAGE_QUALITY?: string }): ImageDeps {
  const base = buildGatewayDeps(db, env);
  const quality = env.STUDIO_IMAGE_QUALITY === "low" || env.STUDIO_IMAGE_QUALITY === "high" ? env.STUDIO_IMAGE_QUALITY : "medium";
  const providers: Partial<Record<ModelInfo["provider"], ImageProvider>> = {};
  if (env.OPENAI_API_KEY) providers.openai = openAiImageProvider(env.OPENAI_API_KEY, fetch, quality);
  if (env.GOOGLE_AI_API_KEY) providers.google = googleImageProvider(env.GOOGLE_AI_API_KEY);
  return {
    ledger: base.ledger,
    usage: base.usage,
    costs: base.costs,
    imageProviderFor(model) {
      let info;
      try {
        info = getModel(model);
      } catch {
        throw new AppError("VALIDATION_ERROR", "That image model is not available.", 400);
      }
      if (info.capability !== "image") throw new AppError("VALIDATION_ERROR", "That is not an image model.", 400);
      const p = providers[info.provider];
      if (!p) throw new AppError("INTERNAL_ERROR", "Image generation is not set up on this server yet. Nothing was charged.", 503);
      return p;
    },
  };
}
