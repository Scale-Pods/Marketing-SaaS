import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, type AskProviderId } from "@growth-os/shared";
import {
  cachedCostSource,
  chatTextProvider,
  claudeChat,
  geminiChat,
  getModel,
  googleTextProvider,
  openAiChat,
  openAiEmbedder,
  openAiTextProvider,
  type MeteredDeps,
  supabaseCostSource,
  supabaseLedger,
  supabaseUsageRecorder,
  type GatewayDeps,
  type ModelInfo,
  type TextProvider,
} from "@growth-os/ai";

/** Default text model for research jobs. A model with a price row in ai_cost_table. */
export const DEFAULT_TEXT_MODEL = "gpt-6-luna";

/** How hard the stronger models think. More costs more, and the sections are short. */
const WRITING_LEVEL = "low";

export interface AiKeys {
  OPENAI_API_KEY?: string;
  GOOGLE_AI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
}

/** The AI companies this worker has a key for, told to the website once a minute. */
export const aiMakers = (env: AiKeys): AskProviderId[] => [
  ...(env.ANTHROPIC_API_KEY ? (["anthropic"] as const) : []),
  ...(env.OPENAI_API_KEY ? (["openai"] as const) : []),
  ...(env.GOOGLE_AI_API_KEY ? (["google"] as const) : []),
];

/**
 * The AI gateway wired to the real ledger, usage table, price table and providers.
 * A missing provider key refuses the call before any credits are reserved.
 */
export function buildGatewayDeps(db: SupabaseClient, env: AiKeys): GatewayDeps {
  const quick: Partial<Record<AskProviderId, TextProvider>> = {};
  if (env.OPENAI_API_KEY) quick.openai = openAiTextProvider(env.OPENAI_API_KEY);
  if (env.GOOGLE_AI_API_KEY) quick.google = googleTextProvider(env.GOOGLE_AI_API_KEY);
  // The stronger models people choose. They think first, so they go through the connections that count that thinking.
  const strong: Partial<Record<AskProviderId, TextProvider>> = {};
  if (env.ANTHROPIC_API_KEY) strong.anthropic = chatTextProvider(claudeChat(env.ANTHROPIC_API_KEY), WRITING_LEVEL);
  if (env.OPENAI_API_KEY) strong.openai = chatTextProvider(openAiChat(env.OPENAI_API_KEY), WRITING_LEVEL);
  if (env.GOOGLE_AI_API_KEY) strong.google = chatTextProvider(geminiChat(env.GOOGLE_AI_API_KEY), WRITING_LEVEL);

  return {
    ledger: supabaseLedger((fn, args) => db.rpc(fn, args)),
    usage: supabaseUsageRecorder((row) => db.from("ai_usage").insert(row)),
    costs: cachedCostSource(
      supabaseCostSource((model) =>
        db.from("ai_cost_table").select("model, unit, usd_per_unit").eq("model", model).eq("active", true).maybeSingle() as never,
      ),
    ),
    providerFor(model) {
      let info: ModelInfo;
      try {
        info = getModel(model);
      } catch {
        throw new AppError("INTERNAL_ERROR", "That AI model is not available.", 500);
      }
      const p = (info.splitPrice ? strong : quick)[info.provider];
      if (!p) throw new AppError("INTERNAL_ERROR", "AI is not set up on this server yet. Nothing was charged.", 503);
      return p;
    },
  };
}

/** The gateway plus embeddings, for checks that make several cheap calls and are billed once per run (Trend Alerts). */
export function buildMeteredDeps(db: SupabaseClient, env: AiKeys): MeteredDeps {
  const base = buildGatewayDeps(db, env);
  const embedder = env.OPENAI_API_KEY ? openAiEmbedder(env.OPENAI_API_KEY) : null;
  return {
    ...base,
    embedderFor() {
      if (!embedder) throw new AppError("INTERNAL_ERROR", "AI is not set up on this server yet. Nothing was charged.", 503);
      return embedder;
    },
  };
}
