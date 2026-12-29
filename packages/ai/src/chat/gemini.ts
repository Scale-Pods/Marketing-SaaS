// Gemini, through generateContent. The model's parts go back exactly as they came, thought signatures included.
import { ProviderFailure } from "../ports";
import { httpFailure, readEvents, why } from "./sse";
import type { ChatEngine, ChatHistoryTurn, ChatToolCall, ChatToolResult, ChatTurnResult } from "./types";

interface Part {
  text?: string;
  thought?: boolean;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  [other: string]: unknown;
}

interface Chunk {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; cachedContentTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: { message?: string; code?: number };
}

const BLOCKED = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION", "IMAGE_SAFETY"]);

function toContent(t: ChatHistoryTurn): { role: string; parts: unknown[] } {
  if (t.role === "assistant") return { role: "model", parts: [{ text: t.text }] };
  const files = (t.files ?? []).map((f) => ({ inline_data: { mime_type: f.contentType, data: f.base64 } }));
  return { role: "user", parts: [...files, ...(t.text ? [{ text: t.text }] : [])] };
}

export function geminiChat(apiKey: string, fetchImpl: typeof fetch = fetch): ChatEngine {
  return (start) => {
    const contents: unknown[] = start.history.map(toContent);
    const declarations = start.tools.map((t) => ({
      name: t.name,
      description: t.description,
      ...(Object.keys(t.parameters.properties).length ? { parameters: t.parameters } : {}),
    }));
    // ids the API gave, so a made-up one is never sent back to it
    let given = new Set<string>();
    return {
      async turn({ maxOutputTokens, signal, onText }): Promise<ChatTurnResult> {
        let res: Response;
        try {
          res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(start.model)}:streamGenerateContent?alt=sse`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: start.system }] },
              contents,
              ...(declarations.length ? { tools: [{ functionDeclarations: declarations }] } : {}),
              generationConfig: { maxOutputTokens, thinkingConfig: { thinkingLevel: start.level } },
            }),
            signal,
          });
        } catch (e) {
          throw new ProviderFailure(`google request failed: ${why(e)}`, null, true);
        }
        if (!res.ok) throw httpFailure("google", res.status, await res.text());

        const parts: Part[] = [];
        let finish: string | undefined;
        let blocked = false;
        let meta: Chunk["usageMetadata"];
        for await (const chunk of readEvents<Chunk>("google", res)) {
          if (chunk.error) throw new ProviderFailure(`google stopped: ${(chunk.error.message ?? "error").slice(0, 200)}`, chunk.error.code ?? null, false);
          if (chunk.promptFeedback?.blockReason) blocked = true;
          meta = chunk.usageMetadata ?? meta;
          const candidate = chunk.candidates?.[0];
          finish = candidate?.finishReason ?? finish;
          for (const part of candidate?.content?.parts ?? []) {
            parts.push(part);
            if (part.text && !part.thought) onText(part.text);
          }
        }
        const cached = meta?.cachedContentTokenCount ?? 0;
        const usage = {
          input: Math.max(0, (meta?.promptTokenCount ?? 0) - cached),
          cached,
          write: 0,
          output: (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0),
        };
        if (blocked || (finish && BLOCKED.has(finish))) return { stop: "refused", calls: [], usage };
        if (finish === "MAX_TOKENS") return { stop: "length", calls: [], usage };
        if (!finish) throw new ProviderFailure("google's answer was cut off", null, true);
        if (finish !== "STOP") throw new ProviderFailure(`google stopped: ${finish.slice(0, 60)}`, null, false);

        given = new Set();
        const calls: ChatToolCall[] = parts.flatMap((p, i) => {
          if (!p.functionCall) return [];
          if (p.functionCall.id) given.add(p.functionCall.id);
          return [{ id: p.functionCall.id ?? `call-${i}`, name: p.functionCall.name, args: p.functionCall.args ?? {} }];
        });
        if (!calls.length) return { stop: "done", calls: [], usage };
        contents.push({ role: "model", parts });
        return { stop: "tools", calls, usage };
      },
      results(results: ChatToolResult[]) {
        contents.push({
          role: "user",
          parts: results.map((r) => ({
            functionResponse: { name: r.name, ...(given.has(r.id) ? { id: r.id } : {}), response: r.isError ? { error: r.content } : { result: r.content } },
          })),
        });
      },
    };
  };
}
