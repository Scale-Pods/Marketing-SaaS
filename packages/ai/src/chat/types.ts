// The shape every chat model is spoken to in. Each provider keeps its own transcript behind `ChatSession`, adding only
// to the end of it, so whatever the model needs sent back (thinking, reasoning, signatures) goes back untouched.
import type { AskLevel } from "@growth-os/shared";

export interface ChatAttachment {
  name: string;
  contentType: string;
  base64: string;
}

export interface ChatHistoryTurn {
  role: "user" | "assistant";
  text: string;
  files?: ChatAttachment[];
}

/** A JSON schema kept to what all three providers accept. */
export type ChatToolSchema = {
  type: "object";
  properties: Record<string, { type: "string" | "integer" | "boolean"; description?: string; enum?: string[] }>;
  required?: string[];
};

export interface ChatTool {
  name: string;
  description: string;
  parameters: ChatToolSchema;
}

export interface ChatToolCall {
  id: string;
  name: string;
  /** null when the model wrote arguments that could not be read. */
  args: Record<string, unknown> | null;
}

export interface ChatToolResult {
  id: string;
  name: string;
  content: string;
  isError: boolean;
}

/** `input` is what was read at full price; `cached` and `write` are read from and written to the provider's cache. */
export interface ChatTurnUsage {
  input: number;
  cached: number;
  write: number;
  output: number;
}

export interface ChatTurnResult {
  stop: "done" | "tools" | "length" | "refused";
  calls: ChatToolCall[];
  usage: ChatTurnUsage;
}

export interface ChatTurnOptions {
  maxOutputTokens: number;
  signal: AbortSignal;
  onText(piece: string): void;
}

export interface ChatSession {
  /** One reply from the model. On failure it throws ProviderFailure and the transcript is left as it was. */
  turn(options: ChatTurnOptions): Promise<ChatTurnResult>;
  /** The answers to the last turn's tool calls. */
  results(results: ChatToolResult[]): void;
}

export interface ChatStart {
  model: string;
  level: AskLevel;
  system: string;
  tools: ChatTool[];
  history: ChatHistoryTurn[];
  /** One question, never continued: nothing is written to the provider's cache, which costs extra. */
  once?: boolean;
}

export type ChatEngine = (start: ChatStart) => ChatSession;
