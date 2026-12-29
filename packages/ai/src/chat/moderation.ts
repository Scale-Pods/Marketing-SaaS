// The safety check for chat: OpenAI's moderation model, which is free. Questions, attached pictures and answers.
import { ProviderFailure } from "../ports";
import { httpFailure, why } from "./sse";

export interface ChatModerator {
  /** `images` are data URLs. True when the content must not be used. */
  flagged(text: string, images?: string[]): Promise<boolean>;
}

export function openAiModerator(apiKey: string, fetchImpl: typeof fetch = fetch): ChatModerator {
  async function one(input: unknown): Promise<boolean> {
    let res: Response;
    try {
      res = await fetchImpl("https://api.openai.com/v1/moderations", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: "omni-moderation-latest", input }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new ProviderFailure(`moderation request failed: ${why(e)}`, null, true);
    }
    if (!res.ok) throw httpFailure("moderation", res.status, await res.text());
    const j = (await res.json()) as { results?: { flagged?: boolean }[] };
    if (!j.results?.length) throw new ProviderFailure("moderation returned no result", res.status, false);
    return j.results.some((r) => r.flagged === true);
  }
  return {
    async flagged(text, images = []) {
      // one picture per call: that is all the model takes
      const checks = [...(text.trim() ? [one([{ type: "text", text }])] : []), ...images.map((url) => one([{ type: "image_url", image_url: { url } }]))];
      return (await Promise.all(checks)).some(Boolean);
    },
  };
}
