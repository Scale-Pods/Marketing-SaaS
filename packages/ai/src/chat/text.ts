// The chat connections, used for one question and one answer: how reports and strategies reach Claude, Gemini and OpenAI.
import type { AskLevel } from "@growth-os/shared";
import { ProviderFailure, type TextProvider } from "../ports";
import type { ChatEngine } from "./types";

/** These models think before they write, and thinking counts as writing: room for it on top of the answer itself. */
const THINKING_ROOM = 6_000;

export function chatTextProvider(engine: ChatEngine, level: AskLevel): TextProvider {
  return {
    timeoutMs: 150_000,
    async generate(req) {
      const session = engine({ model: req.model, level, system: req.system, tools: [], once: true, history: [{ role: "user", text: req.user, ...(req.files?.length ? { files: [...req.files] } : {}) }] });
      let text = "";
      const { stop, usage } = await session.turn({
        maxOutputTokens: req.maxOutputTokens + THINKING_ROOM,
        signal: req.signal ?? AbortSignal.timeout(150_000),
        onText: (piece) => void (text += piece),
      });
      if (stop === "refused") throw new ProviderFailure("the model declined this request", null, false);
      if (stop === "length") throw new ProviderFailure("the answer was too long and was cut off", null, false);
      if (!text.trim()) throw new ProviderFailure("the model returned no text", null, true);
      return { text, inputTokens: usage.input, cachedTokens: usage.cached, writeTokens: usage.write, outputTokens: usage.output };
    },
  };
}
