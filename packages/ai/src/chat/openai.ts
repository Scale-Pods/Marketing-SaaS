// OpenAI, through the Responses API (the current models need it for tool calls). Nothing is stored at OpenAI: the
// whole transcript is sent each time, with the model's own output items (reasoning included) returned as they were.
import { ProviderFailure } from "../ports";
import { httpFailure, parseArgs, readEvents, why } from "./sse";
import type { ChatEngine, ChatHistoryTurn, ChatToolResult, ChatTurnResult } from "./types";

interface OutputItem {
  type: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: { type: string }[];
}

interface ResponseBody {
  output?: OutputItem[];
  incomplete_details?: { reason?: string } | null;
  error?: { message?: string; code?: string } | null;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  } | null;
}

interface StreamEvent {
  type: string;
  delta?: string;
  message?: string;
  response?: ResponseBody;
}

function toItem(t: ChatHistoryTurn): unknown {
  if (t.role === "assistant") return { role: "assistant", content: t.text };
  const files = (t.files ?? []).map((f) => {
    const data = `data:${f.contentType};base64,${f.base64}`;
    return f.contentType === "application/pdf" ? { type: "input_file", filename: f.name, file_data: data } : { type: "input_image", image_url: data };
  });
  return { role: "user", content: [...files, ...(t.text ? [{ type: "input_text", text: t.text }] : [])] };
}

export function openAiChat(apiKey: string, fetchImpl: typeof fetch = fetch): ChatEngine {
  return (start) => {
    const input: unknown[] = start.history.map(toItem);
    const tools = start.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false }));
    return {
      async turn({ maxOutputTokens, signal, onText }): Promise<ChatTurnResult> {
        let res: Response;
        try {
          res = await fetchImpl("https://api.openai.com/v1/responses", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model: start.model,
              instructions: start.system,
              input,
              ...(tools.length ? { tools } : {}),
              reasoning: { effort: start.level },
              max_output_tokens: maxOutputTokens,
              store: false,
              stream: true,
            }),
            signal,
          });
        } catch (e) {
          throw new ProviderFailure(`openai request failed: ${why(e)}`, null, true);
        }
        if (!res.ok) throw httpFailure("openai", res.status, await res.text());

        let body: ResponseBody | null = null;
        for await (const event of readEvents<StreamEvent>("openai", res)) {
          if (event.type === "response.output_text.delta" && event.delta) onText(event.delta);
          else if (event.type === "response.completed" || event.type === "response.incomplete") body = event.response ?? null;
          else if (event.type === "response.failed" || event.type === "error") {
            const message = event.response?.error?.message ?? event.message ?? "error";
            const code = event.response?.error?.code;
            throw new ProviderFailure(`openai stopped: ${message.slice(0, 200)}`, null, code === "server_error" || code === "rate_limit_exceeded");
          }
        }
        // a connection that closes early must not pass as a finished answer
        if (!body) throw new ProviderFailure("openai's answer was cut off", null, true);

        const cached = body.usage?.input_tokens_details?.cached_tokens ?? 0;
        const write = body.usage?.input_tokens_details?.cache_write_tokens ?? 0;
        const usage = { input: Math.max(0, (body.usage?.input_tokens ?? 0) - cached - write), cached, write, output: body.usage?.output_tokens ?? 0 };
        const output = body.output ?? [];
        const reason = body.incomplete_details?.reason;
        if (reason === "content_filter" || output.some((o) => o.content?.some((c) => c.type === "refusal"))) return { stop: "refused", calls: [], usage };
        if (reason) return { stop: "length", calls: [], usage };
        const calls = output.flatMap((o) => (o.type === "function_call" && o.call_id && o.name ? [{ id: o.call_id, name: o.name, args: parseArgs(o.arguments ?? "") }] : []));
        if (!calls.length) return { stop: "done", calls: [], usage };
        input.push(...output);
        return { stop: "tools", calls, usage };
      },
      results(results: ChatToolResult[]) {
        for (const r of results) input.push({ type: "function_call_output", call_id: r.id, output: r.content });
      },
    };
  };
}
