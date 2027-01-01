import { ProviderFailure, type Embedder, type TextFile, type TextProvider, type TextRequest, type TextResponse } from "./ports";
import type { ChatProvider, ChatRequest } from "./support";

function failure(provider: string, status: number, body: string): ProviderFailure {
  // Short, with anything that looks like a key removed: this text goes into the worker log.
  const snippet = body.replace(/(sk-|AIza)[A-Za-z0-9_*.-]+/g, "[key]").replace(/\s+/g, " ").slice(0, 160);
  return new ProviderFailure(`${provider} returned ${status}: ${snippet}`, status, status === 429 || status >= 500);
}

/** The words alone, or the files and then the words. */
function openAiContent(user: string, files: readonly TextFile[] = []): unknown {
  if (files.length === 0) return user;
  const parts = files.map((f) => {
    const data = `data:${f.contentType};base64,${f.base64}`;
    return f.contentType === "application/pdf" ? { type: "file", file: { filename: f.name, file_data: data } } : { type: "image_url", image_url: { url: data } };
  });
  return [...parts, { type: "text", text: user }];
}

export function openAiTextProvider(apiKey: string, fetchImpl: typeof fetch = fetch): TextProvider {
  return {
    async generate(req: TextRequest): Promise<TextResponse> {
      let res: Response;
      try {
        res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: req.model,
            messages: [
              { role: "system", content: req.system },
              { role: "user", content: openAiContent(req.user, req.files) },
            ],
            max_completion_tokens: req.maxOutputTokens,
            // GPT-6 reasons by default, and hidden reasoning is billed and counts against the limit above.
            ...(req.model.startsWith("gpt-6") ? { reasoning_effort: "none" } : {}),
            ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
            ...(req.jsonMode ? { response_format: { type: "json_object" } } : {}),
          }),
          signal: req.signal,
        });
      } catch (e) {
        throw new ProviderFailure(`openai request failed: ${e instanceof Error ? e.name : "error"}`, null, true);
      }
      if (!res.ok) throw failure("openai", res.status, await res.text());
      const j = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = j.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new ProviderFailure("openai returned no text", res.status, false);
      return { text, inputTokens: j.usage?.prompt_tokens ?? 0, outputTokens: j.usage?.completion_tokens ?? 0 };
    },
  };
}

export function googleTextProvider(apiKey: string, fetchImpl: typeof fetch = fetch): TextProvider {
  return {
    async generate(req: TextRequest): Promise<TextResponse> {
      let res: Response;
      try {
        res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req.system }] },
            contents: [{ role: "user", parts: [...(req.files ?? []).map((f) => ({ inlineData: { mimeType: f.contentType, data: f.base64 } })), { text: req.user }] }],
            generationConfig: {
              maxOutputTokens: req.maxOutputTokens,
              ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
              ...(req.jsonMode ? { responseMimeType: "application/json" } : {}),
            },
          }),
          signal: req.signal,
        });
      } catch (e) {
        throw new ProviderFailure(`google request failed: ${e instanceof Error ? e.name : "error"}`, null, true);
      }
      if (!res.ok) throw failure("google", res.status, await res.text());
      const j = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
      if (!text) throw new ProviderFailure("google returned no text", res.status, false);
      return { text, inputTokens: j.usageMetadata?.promptTokenCount ?? 0, outputTokens: j.usageMetadata?.candidatesTokenCount ?? 0 };
    },
  };
}

export function openAiEmbedder(apiKey: string, fetchImpl: typeof fetch = fetch): Embedder {
  return {
    async embed(model, inputs, signal) {
      let res: Response;
      try {
        res = await fetchImpl("https://api.openai.com/v1/embeddings", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, input: inputs }),
          signal,
        });
      } catch (e) {
        throw new ProviderFailure(`openai embeddings request failed: ${e instanceof Error ? e.name : "error"}`, null, true);
      }
      if (!res.ok) throw failure("openai", res.status, await res.text());
      const j = (await res.json()) as { data?: { embedding?: number[]; index?: number }[]; usage?: { total_tokens?: number } };
      const rows = [...(j.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (rows.length !== inputs.length || rows.some((r) => !Array.isArray(r.embedding))) throw new ProviderFailure("openai returned unexpected embeddings", res.status, false);
      return { vectors: rows.map((r) => r.embedding as number[]), tokens: j.usage?.total_tokens ?? 0 };
    },
  };
}

/** OpenAI, answering in pieces (server-sent events), with earlier turns of the conversation. */
export function openAiChatProvider(apiKey: string, fetchImpl: typeof fetch = fetch): ChatProvider {
  return {
    async *stream(req: ChatRequest) {
      let res: Response;
      try {
        res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: req.model,
            messages: [{ role: "system", content: req.system }, ...req.history.map((t) => ({ role: t.role, content: t.text })), { role: "user", content: req.user }],
            max_completion_tokens: req.maxOutputTokens,
            stream: true,
            // the token counts arrive in one last piece
            stream_options: { include_usage: true },
            // GPT-6 reasons by default, and hidden reasoning is billed and counts against the limit above.
            ...(req.model.startsWith("gpt-6") ? { reasoning_effort: "none" } : req.temperature !== undefined ? { temperature: req.temperature } : {}),
          }),
          signal: req.signal,
        });
      } catch (e) {
        throw new ProviderFailure(`openai request failed: ${e instanceof Error ? e.name : "error"}`, null, true);
      }
      if (!res.ok) throw failure("openai", res.status, await res.text());
      if (!res.body) throw new ProviderFailure("openai returned no stream", res.status, true);

      const usage = { inputTokens: 0, outputTokens: 0 };
      let ended = false;
      const read = function* (line: string): Generator<string> {
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          ended = true;
          return;
        }
        let j: {
          choices?: { delta?: { content?: string | null } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
          error?: { message?: string };
        };
        try {
          j = JSON.parse(data);
        } catch {
          throw new ProviderFailure("openai sent a piece that could not be read", null, false);
        }
        if (j.error) throw new ProviderFailure(`openai stopped: ${(j.error.message ?? "error").slice(0, 160)}`, null, false);
        if (j.usage) {
          usage.inputTokens = j.usage.prompt_tokens ?? 0;
          usage.outputTokens = j.usage.completion_tokens ?? 0;
        }
        const text = j.choices?.[0]?.delta?.content;
        if (text) yield text;
      };

      const decoder = new TextDecoder();
      const reader = res.body.getReader();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = done ? "" : lines.pop()!;
          for (const line of lines) yield* read(line);
          if (done) break;
        }
      } catch (e) {
        if (e instanceof ProviderFailure) throw e;
        throw new ProviderFailure(`openai stream broke: ${e instanceof Error ? e.name : "error"}`, null, true);
      }
      // a connection that closes early must not pass as a finished answer
      if (!ended) throw new ProviderFailure("openai's answer was cut off", null, true);
      return usage;
    },
  };
}
