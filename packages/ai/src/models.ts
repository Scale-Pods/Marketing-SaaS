export type Capability = "text" | "image" | "video" | "speech" | "music" | "moderation";

export interface ModelInfo {
  id: string;
  provider: "openai" | "google" | "anthropic";
  capability: Capability;
  label: string;
  aspectRatios?: string[];
  maxVariants?: number;
  acceptsReferenceImage?: boolean;
  /** Longest clip in seconds, video only. */
  maxSeconds?: number;
  /** Priced by what is read and what is written ("<id>@in", "@cached", "@write", "@out"), not by one price for both. */
  splitPrice?: boolean;
}

/**
 * Model registry. Ids must match rows in `ai_cost_table` so every model has a price.
 * Image and video entries are seeded from the current system; their functions arrive with P07.
 */
export const MODELS: readonly ModelInfo[] = [
  { id: "gemini-3.1-flash-lite", provider: "google", capability: "text", label: "Gemini 3.1 Flash-Lite" },
  { id: "gemini-3.8-flash", provider: "google", capability: "text", label: "Gemini 3.8 Flash", splitPrice: true },
  { id: "gpt-6-luna", provider: "openai", capability: "text", label: "GPT-6 Luna" },
  { id: "gpt-6.2-sol", provider: "openai", capability: "text", label: "GPT-6.2 Sol", splitPrice: true },
  { id: "claude-sonnet-5-6", provider: "anthropic", capability: "text", label: "Claude Sonnet 5.6", splitPrice: true },
  { id: "text-embedding-3-small", provider: "openai", capability: "text", label: "OpenAI embeddings (small)" },
  // Image models: one image per call; variants are separate calls. Every ratio is cropped to exact size by the worker.
  {
    id: "gpt-image-2.6-flare",
    provider: "openai",
    capability: "image",
    label: "OpenAI image (fast)",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  {
    id: "gpt-image-2.6-sunburst",
    provider: "openai",
    capability: "image",
    label: "OpenAI image (most detail, slower)",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  {
    id: "gemini-3.1-flash-lite-image",
    provider: "google",
    capability: "image",
    label: "Gemini image (fast)",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  {
    id: "gemini-2.5-flash-image",
    provider: "google",
    capability: "image",
    label: "Gemini image (older)",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  {
    id: "gemini-nano-banana-3",
    provider: "google",
    capability: "image",
    label: "Nano Banana 3",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  {
    id: "gemini-3-pro-image",
    provider: "google",
    capability: "image",
    label: "Google Pro image",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  // Video: prices are per second and depend on the resolution, so the cost table holds "<id>@<resolution>" rows
  // (see videoCostModel in @growth-os/shared). Veo 3.1 preview models were shut down by Google on 2026-10-22.
  { id: "gemini-omni-1.2-flash", provider: "google", capability: "video", label: "Gemini Omni Flash", maxSeconds: 15, aspectRatios: ["9:16", "16:9"] },
];

/** The default image model: the fast, cheap one. */
export const DEFAULT_IMAGE_MODEL = "gpt-image-2.6-flare";

/**
 * Models their maker has shut down or is shutting down, with what replaces them. Saved jobs, batches and server
 * settings may still name the old id, so it is swapped here. (OpenAI: gpt-image-1 on 2026-10-23, gpt-image-1-mini
 * on 2026-12-01, gpt-4o-mini on 2027-01-14.)
 */
const RETIRED_MODELS: Record<string, string> = {
  "gpt-image-1-mini": "gpt-image-2.6-flare",
  "gpt-image-1": "gpt-image-2.6-sunburst",
  "gpt-4o-mini": "gpt-6-luna",
};

export function currentModel(id: string): string {
  return RETIRED_MODELS[id] ?? id;
}

export function imageModels(): ModelInfo[] {
  return MODELS.filter((m) => m.capability === "image");
}

export function getModel(id: string): ModelInfo {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model: ${id}`);
  return m;
}
