import { CREDIT_DEFAULTS, askCostUsd, type AskTokens } from "@growth-os/shared";
import { MODELS } from "./models";

export interface CostRow {
  model: string;
  unit: "per_1k_tokens" | "per_image" | "per_second" | string;
  usdPerUnit: number;
}

/** Reads prices. The real implementation reads `ai_cost_table` and caches it, so prices change without a deploy. */
export interface CostSource {
  get(model: string): Promise<CostRow>;
}

export function usdToCredits(usd: number, creditsPerUsd: number = CREDIT_DEFAULTS.CREDITS_PER_USD): number {
  if (usd <= 0) return 0;
  return Math.max(1, Math.ceil(usd * creditsPerUsd));
}

export function costUsd(row: CostRow, units: number): number {
  return Math.round(row.usdPerUnit * units * 1e6) / 1e6;
}

/** What a text model charges for these tokens. Models with separate prices for reading and writing use those. */
export async function textPrice(costs: CostSource, model: string): Promise<(t: AskTokens) => number> {
  if (MODELS.find((m) => m.id === model)?.splitPrice) {
    const [input, cached, write, output] = await Promise.all(["@in", "@cached", "@write", "@out"].map(async (kind) => (await costs.get(model + kind)).usdPerUnit));
    const rates = { input: input!, cached: cached!, write: write!, output: output! };
    return (t) => askCostUsd(rates, t);
  }
  const row = await costs.get(model);
  return (t) => costUsd(row, (t.input + t.cached + t.write + t.output) / 1000);
}

/** Rough token estimate for pricing a request before it is sent (about 4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Cache wrapper: one lookup per model per `ttlMs`. */
export function cachedCostSource(inner: CostSource, ttlMs = 60_000, now: () => number = Date.now): CostSource {
  const cache = new Map<string, { row: CostRow; at: number }>();
  return {
    async get(model) {
      const hit = cache.get(model);
      if (hit && now() - hit.at < ttlMs) return hit.row;
      const row = await inner.get(model);
      cache.set(model, { row, at: now() });
      return row;
    },
  };
}
