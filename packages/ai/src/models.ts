export type Capability = "text" | "image" | "video" | "speech" | "music" | "moderation";

export interface ModelInfo {
  id: string;
  provider: "openai" | "google";
  capability: Capability;
  label: string;
  aspectRatios?: string[];
  maxVariants?: number;
  acceptsReferenceImage?: boolean;
  /** Longest clip in seconds, video only. */
  maxSeconds?: number;
}

/**
 * Model registry. Ids must match rows in `ai_cost_table` so every model has a price.
 * Image and video entries are seeded from the current system; their functions arrive with P07.
 */
export const MODELS: readonly ModelInfo[] = [
  { id: "gemini-3.1-flash-lite", provider: "google", capability: "text", label: "Gemini 3.1 Flash-Lite" },
  { id: "gemini-3.8-flash", provider: "google", capability: "text", label: "Gemini 3.8 Flash" },
  { id: "gpt-4o-mini", provider: "openai", capability: "text", label: "GPT-4o mini" },
  { id: "text-embedding-3-small", provider: "openai", capability: "text", label: "OpenAI embeddings (small)" },
  // Image models: one image per call; variants are separate calls. Every ratio is cropped to exact size by the worker.
  {
    id: "gpt-image-1-mini",
    provider: "openai",
    capability: "image",
    label: "OpenAI image (fast, cheapest)",
    aspectRatios: ["1:1", "4:5", "9:16", "16:9", "3:2", "2:3"],
    maxVariants: 4,
    acceptsReferenceImage: true,
  },
  {
    id: "gpt-image-1",
    provider: "openai",
    capability: "image",
    label: "OpenAI image (best for clean graphics)",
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
  // Video: prices are per second and depend on the resolution, so the cost table holds "<id>@<resolution>" rows
  // (see videoCostModel in @growth-os/shared). The Veo ids here are the engines customers choose between.
  { id: "veo-3.1-lite", provider: "google", capability: "video", label: "Veo 3.1 Lite", maxSeconds: 8, aspectRatios: ["9:16", "16:9"] },
  { id: "veo-3.1-fast", provider: "google", capability: "video", label: "Veo 3.1 Fast", maxSeconds: 8, aspectRatios: ["9:16", "16:9"] },
  { id: "veo-3.1-standard", provider: "google", capability: "video", label: "Veo 3.1 Standard", maxSeconds: 8, aspectRatios: ["9:16", "16:9"] },
];

/** The default image model: the cheapest one. */
export const DEFAULT_IMAGE_MODEL = "gpt-image-1-mini";

export function imageModels(): ModelInfo[] {
  return MODELS.filter((m) => m.capability === "image");
}

export function getModel(id: string): ModelInfo {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model: ${id}`);
  return m;
}
