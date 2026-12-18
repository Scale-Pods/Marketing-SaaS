import type { ImageBytes, ImageProvider, ImageRequest } from "./images";
import { ProviderFailure } from "./ports";

function failure(provider: string, status: number, body: string): ProviderFailure {
  // Short, with anything that looks like a key removed: this text goes into the worker log.
  const snippet = body.replace(/(sk-|AIza)[A-Za-z0-9_*.-]+/g, "[key]").replace(/\s+/g, " ").slice(0, 200);
  return new ProviderFailure(`${provider} returned ${status}: ${snippet}`, status, status === 429 || status >= 500);
}

/** OpenAI renders three sizes. The worker crops to the exact ratio afterwards. */
export function openAiSizeFor(aspectRatio: string): "1024x1024" | "1024x1536" | "1536x1024" {
  const [w, h] = aspectRatio.split(":").map(Number);
  if (!w || !h || w === h) return "1024x1024";
  return w > h ? "1536x1024" : "1024x1536";
}

/** OpenAI bills GPT Image 2.6 by the token (USD per token, from their pricing page, 2026-12-18). */
const OPENAI_TOKEN_USD = { textIn: 5 / 1e6, imageIn: 8 / 1e6, imageOut: 30 / 1e6 };

interface OpenAiUsage {
  output_tokens?: number;
  input_tokens_details?: { text_tokens?: number; image_tokens?: number };
}

function openAiUsd(u: OpenAiUsage | undefined): number | undefined {
  if (!u?.output_tokens) return undefined;
  const text = u.input_tokens_details?.text_tokens ?? 0;
  const image = u.input_tokens_details?.image_tokens ?? 0;
  const usd = text * OPENAI_TOKEN_USD.textIn + image * OPENAI_TOKEN_USD.imageIn + u.output_tokens * OPENAI_TOKEN_USD.imageOut;
  return Math.round(usd * 1e6) / 1e6;
}

/** Gemini accepts the ratio itself. Ratios it does not list fall back to the nearest one. */
export function geminiRatioFor(aspectRatio: string): string {
  const supported = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
  return supported.includes(aspectRatio) ? aspectRatio : "1:1";
}

function decode(b64: string | undefined, provider: string, status: number): Uint8Array {
  if (!b64) throw new ProviderFailure(`${provider} returned no image`, status, false);
  return new Uint8Array(Buffer.from(b64, "base64"));
}

export function openAiImageProvider(apiKey: string, fetchImpl: typeof fetch = fetch, quality: "low" | "medium" | "high" = "medium"): ImageProvider {
  return {
    async generate(req: ImageRequest): Promise<ImageBytes> {
      const size = openAiSizeFor(req.aspectRatio);
      let res: Response;
      try {
        if (req.reference) {
          // A reference image goes through the edits endpoint (no mask = restyle guided by the reference).
          const form = new FormData();
          form.set("model", req.model);
          form.set("prompt", req.prompt);
          form.set("size", size);
          form.set("quality", quality);
          form.set("n", "1");
          form.append("image[]", new Blob([new Uint8Array(req.reference.data)], { type: req.reference.mimeType }), "reference");
          res = await fetchImpl("https://api.openai.com/v1/images/edits", { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: req.signal });
        } else {
          res = await fetchImpl("https://api.openai.com/v1/images/generations", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ model: req.model, prompt: req.prompt, n: 1, size, quality }),
            signal: req.signal,
          });
        }
      } catch (e) {
        // A timeout is not retried: the service may still finish (and bill) the first request.
        const name = e instanceof Error ? e.name : "error";
        throw new ProviderFailure(`openai image request failed: ${name}`, null, name !== "TimeoutError");
      }
      if (!res.ok) throw failure("openai", res.status, await res.text());
      const j = (await res.json()) as { data?: { b64_json?: string }[]; usage?: OpenAiUsage };
      return { data: decode(j.data?.[0]?.b64_json, "openai", res.status), mimeType: "image/png", usd: openAiUsd(j.usage) };
    },
  };
}

export function googleImageProvider(apiKey: string, fetchImpl: typeof fetch = fetch): ImageProvider {
  return {
    async generate(req: ImageRequest): Promise<ImageBytes> {
      const parts: unknown[] = [{ text: req.prompt }];
      if (req.reference) parts.push({ inlineData: { mimeType: req.reference.mimeType, data: Buffer.from(req.reference.data).toString("base64") } });
      let res: Response;
      try {
        res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: geminiRatioFor(req.aspectRatio) } },
          }),
          signal: req.signal,
        });
      } catch (e) {
        throw new ProviderFailure(`google image request failed: ${e instanceof Error ? e.name : "error"}`, null, true);
      }
      if (!res.ok) throw failure("google", res.status, await res.text());
      const j = (await res.json()) as {
        candidates?: { finishReason?: string; content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
        promptFeedback?: { blockReason?: string };
      };
      const part = (j.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData?.data);
      if (!part?.inlineData) {
        const why = j.promptFeedback?.blockReason ?? j.candidates?.[0]?.finishReason ?? "no image";
        throw new ProviderFailure(`google returned no image (${why}): safety`, 400, false);
      }
      return { data: decode(part.inlineData.data, "google", res.status), mimeType: part.inlineData.mimeType ?? "image/png" };
    },
  };
}
