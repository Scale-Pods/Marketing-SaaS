// Claude, through the official SDK. Thinking is left to the model (it is adaptive on all of these); effort is the
// control. Thinking blocks are only ever sent back inside the answer that produced them, unchanged.
import Anthropic from "@anthropic-ai/sdk";
import { ProviderFailure } from "../ports";
import { why } from "./sse";
import type { ChatEngine, ChatHistoryTurn, ChatToolResult, ChatTurnResult } from "./types";

/** A declined request is re-run on another model by the API. Claude Haiku has no such fallback. */
const WITHOUT_FALLBACK = new Set(["claude-haiku-5-5"]);
export const CLAUDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";

type Message = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlock;

function toMessage(t: ChatHistoryTurn): Message {
  if (t.role === "assistant") return { role: "assistant", content: t.text };
  const files: Anthropic.Beta.BetaContentBlockParam[] = (t.files ?? []).map((f) =>
    f.contentType === "application/pdf"
      ? { type: "document", title: f.name, source: { type: "base64", media_type: "application/pdf", data: f.base64 } }
      : { type: "image", source: { type: "base64", media_type: f.contentType as "image/png" | "image/jpeg" | "image/webp", data: f.base64 } },
  );
  return { role: "user", content: [...files, ...(t.text ? [{ type: "text" as const, text: t.text }] : [])] };
}

/**
 * What goes back after a reply in which another model took over part way: the first model's thinking and tool calls
 * before the switch are left out, the switch marker stays where it was.
 */
export function afterFallback(content: Block[]): Block[] {
  const at = content.map((b) => b.type).lastIndexOf("fallback");
  if (at < 0) return content;
  return content.filter((b, i) => i >= at || !["thinking", "redacted_thinking", "tool_use"].includes(b.type));
}

export function claudeChat(apiKey: string, fetchImpl?: typeof fetch): ChatEngine {
  const client = new Anthropic({ apiKey, maxRetries: 1, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  return (start) => {
    const messages: Message[] = start.history.map(toMessage);
    const tools: Anthropic.Beta.BetaTool[] = start.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
      eager_input_streaming: true,
    }));
    return {
      async turn({ maxOutputTokens, signal, onText }): Promise<ChatTurnResult> {
        let message: Anthropic.Beta.BetaMessage;
        try {
          const stream = client.beta.messages.stream(
            {
              model: start.model,
              max_tokens: maxOutputTokens,
              system: start.system,
              messages,
              ...(tools.length ? { tools } : {}),
              output_config: { effort: start.level },
              ...(start.once ? {} : { cache_control: { type: "ephemeral" as const } }),
              ...(WITHOUT_FALLBACK.has(start.model) ? {} : { betas: [CLAUDE_FALLBACK_BETA], fallbacks: "default" as const }),
            },
            { signal },
          );
          stream.on("text", (delta) => onText(delta));
          message = await stream.finalMessage();
        } catch (e) {
          if (e instanceof Anthropic.APIUserAbortError) throw new ProviderFailure("claude request was stopped", null, false);
          if (e instanceof Anthropic.APIError) {
            const status = e.status ?? null;
            throw new ProviderFailure(`claude returned ${status ?? "no status"}: ${e.message.slice(0, 200)}`, status, status === null || status === 429 || status >= 500);
          }
          // an unreadable tool input or a dropped connection
          throw new ProviderFailure(`claude request failed: ${why(e)}`, null, true);
        }
        const u = message.usage;
        const usage = {
          input: u.input_tokens,
          cached: u.cache_read_input_tokens ?? 0,
          write: u.cache_creation_input_tokens ?? 0,
          output: u.output_tokens,
        };
        if (message.stop_reason === "refusal") return { stop: "refused", calls: [], usage };
        if (message.stop_reason === "max_tokens" || message.stop_reason === "model_context_window_exceeded") return { stop: "length", calls: [], usage };
        const content = afterFallback(message.content);
        const calls = content.flatMap((b) =>
          b.type === "tool_use"
            ? [{ id: b.id, name: b.name, args: b.input && typeof b.input === "object" && !Array.isArray(b.input) ? (b.input as Record<string, unknown>) : null }]
            : [],
        );
        // only a finished tool request is run: a call cut off by anything else may be half written
        if (message.stop_reason !== "tool_use" || !calls.length) return { stop: "done", calls: [], usage };
        messages.push({ role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] });
        return { stop: "tools", calls, usage };
      },
      results(results: ChatToolResult[]) {
        messages.push({
          role: "user",
          content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content, is_error: r.isError })),
        });
      },
    };
  };
}
