import "server-only";
import {
  ASK_LIMITS, ASK_MODELS, AppError, askCardNote, askCardNotes, askModelsFor, parseObjectKey, pdfPages, sniffContentType,
  type AskActionStatus, type AskCard, type AskFileWeight, type AskModel, type AskProviderId, type AskRates, type AskSend,
} from "@growth-os/shared";
import {
  claudeChat, geminiChat, openAiChat, openAiModerator,
  type AskStore, type ChatAttachment, type ChatEngine, type ChatHistoryTurn, type ChatModerator,
} from "@growth-os/ai";
import type { OrgContext } from "@/lib/api/with-org";
import { createAdminClient } from "@/lib/server-only/supabase-admin";
import { headObject, readObject } from "@/lib/server-only/r2";

/** Stand-ins for local screen tests (never in production). */
const testing = () => process.env.AI_CHAT_PROVIDER === "fake" && process.env.NODE_ENV !== "production";

/** The companies whose models can be used now. The safety check is OpenAI's, so without that key there are none. */
export function askProviders(): AskProviderId[] {
  if (testing()) return ["anthropic", "openai", "google"];
  if (!process.env.OPENAI_API_KEY) return [];
  return [...(process.env.ANTHROPIC_API_KEY ? (["anthropic"] as const) : []), "openai", ...(process.env.GOOGLE_AI_API_KEY ? (["google"] as const) : [])];
}

export function askEngine(provider: AskProviderId): ChatEngine {
  if (testing()) return fakeEngine;
  const key = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, google: process.env.GOOGLE_AI_API_KEY }[provider];
  if (!key) throw new AppError("PROVIDER_ERROR", "That model is not switched on. Choose another.", 503);
  return provider === "anthropic" ? claudeChat(key) : provider === "openai" ? openAiChat(key) : geminiChat(key);
}

export function askModerator(): ChatModerator {
  if (testing()) return { flagged: async (text) => text.includes("blockme") };
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new AppError("PROVIDER_ERROR", "Ask AI is not switched on yet.", 503);
  return openAiModerator(key);
}

const fakeEngine: ChatEngine = (start) => {
  const question = start.history.at(-1)?.text ?? "";
  let step = 0;
  let told = "";
  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => (clearTimeout(t), reject(new Error("stopped"))));
    });
  return {
    async turn({ signal, onText }) {
      const usage = { input: 4000, cached: 0, write: 0, output: 200 };
      // a screen test names the tools it wants, one a line: `tool:suggest_task {"title":"..."}`
      const asked = [...question.matchAll(/^tool:(\w+) (\{.*\})$/gm)].filter((m) => start.tools.some((t) => t.name === m[1]));
      if (step === 0 && asked.length) {
        step++;
        return { stop: "tools", calls: asked.map((m, i) => ({ id: `s${i}`, name: m[1]!, args: JSON.parse(m[2]!) as Record<string, unknown> })), usage };
      }
      if (step++ === 0 && start.tools.some((t) => t.name === "find_tasks")) {
        return { stop: "tools", calls: [{ id: "1", name: "find_tasks", args: { state: "any" } }], usage };
      }
      const slow = question.includes("slow");
      const pieces = slow
        ? Array.from({ length: 60 }, (_, i) => `Line ${i + 1}.\n\n`)
        : ["This is a **test answer**.\n\n", "| Task | Due |\n| --- | --- |\n", "| [T-1 Sample](/board?ticket=1) | today |\n\n", `Files seen: ${start.history.at(-1)?.files?.length ?? 0}. Earlier turns: ${start.history.length - 1}.`, question.startsWith("tool:") ? `\n\nTold: ${told.slice(0, 1500)}` : "", question === "what happened" ? `\n\n${start.history.map((t) => /\[(Cards shown[^\]]*)\]/.exec(t.text)?.[1] ?? "").join(" ")}` : ""];
      for (const piece of pieces) {
        await wait(slow ? 500 : 200, signal);
        onText(piece);
      }
      return { stop: "done", calls: [], usage };
    },
    // what a lookup or a card said, so that a screen test can read it
    results: (all) => void (told = all.map((r) => r.content).join(" ")),
  };
};

// ---- prices --------------------------------------------------------------------------------------------------------
let priced: { at: number; rates: Map<string, AskRates> } | null = null;

export async function askRates(): Promise<Map<string, AskRates>> {
  if (priced && Date.now() - priced.at < 60_000) return priced.rates;
  const ids = ASK_MODELS.flatMap((m) => ["@in", "@cached", "@write", "@out"].map((s) => m.id + s));
  const { data, error } = await createAdminClient().from("ai_cost_table").select("model, usd_per_unit").in("model", ids).eq("active", true);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not read the prices.", 500, error.message);
  const price = new Map((data ?? []).map((r) => [r.model, Number(r.usd_per_unit)]));
  const rates = new Map<string, AskRates>();
  for (const m of ASK_MODELS) {
    const [input, cached, write, output] = ["@in", "@cached", "@write", "@out"].map((s) => price.get(m.id + s));
    // a model without a full price is not offered rather than given away
    if (input === undefined || cached === undefined || write === undefined || output === undefined) continue;
    rates.set(m.id, { input, cached, write, output });
  }
  priced = { at: Date.now(), rates };
  return rates;
}

/** The models this workspace's people can pick now, and the admins' own list. */
export async function askChoices(supabase: OrgContext["supabase"], orgId: string): Promise<{ models: AskModel[]; possible: AskModel[]; allowed: string[] | null; rates: Map<string, AskRates> }> {
  const [org, settings, rates] = await Promise.all([
    supabase.from("organizations").select("plan_id").eq("id", orgId).single(),
    supabase.from("ai_chat_settings").select("models").eq("org_id", orgId).maybeSingle(),
    askRates(),
  ]);
  if (org.error || settings.error) throw new AppError("INTERNAL_ERROR", "Could not read the workspace's models.", 500, org.error?.message ?? settings.error?.message);
  const allowed = settings.data?.models ?? null;
  const args = { providers: askProviders(), planId: org.data.plan_id };
  const possible = askModelsFor({ ...args, allowed: null }).filter((m) => rates.has(m.id));
  return { models: possible.filter((m) => allowed === null || allowed.includes(m.id)), possible, allowed, rates };
}

// ---- attachments ---------------------------------------------------------------------------------------------------
export interface NewFile {
  path: string;
  name: string;
  contentType: string;
  size: number;
  pages: number | null;
  base64: string;
}

const cleanName = (name: string) => name.replace(/[\u0000-\u001f\u007f<>"']/g, "").trim().slice(0, 200) || "file";

/** The files of a new question, checked as they are in storage, not as the browser described them. */
export async function readNewFiles(orgId: string, files: AskSend["files"]): Promise<NewFile[]> {
  return Promise.all(
    files.map(async (f) => {
      const key = parseObjectKey(f.key);
      if (!key || key.orgId !== orgId || key.kind !== "chat-file") throw new AppError("NOT_FOUND", "That file was not found. Please attach it again.", 404);
      const head = await headObject(f.key);
      if (!head) throw new AppError("NOT_FOUND", `“${cleanName(f.name)}” was not uploaded. Please attach it again.`, 404);
      if (head.size <= 0 || head.size > ASK_LIMITS.maxImageBytes) throw new AppError("VALIDATION_ERROR", "A picture can be 10 MB at most.", 413);
      const bytes = await readObject(f.key);
      const type = sniffContentType(bytes.subarray(0, 32));
      if (!type || type !== (head.contentType ?? "").toLowerCase() || !["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(type)) {
        throw new AppError("VALIDATION_ERROR", `“${cleanName(f.name)}” is not a picture or a PDF.`, 422);
      }
      let pages: number | null = null;
      if (type === "application/pdf") {
        if (bytes.length > ASK_LIMITS.maxPdfBytes) throw new AppError("VALIDATION_ERROR", "A PDF can be 4 MB at most.", 413);
        pages = pdfPages(bytes);
        if (pages && pages > ASK_LIMITS.maxPdfPages) throw new AppError("VALIDATION_ERROR", `A PDF can have ${ASK_LIMITS.maxPdfPages} pages at most.`, 413);
      }
      return { path: f.key, name: cleanName(f.name), contentType: type, size: bytes.length, pages, base64: Buffer.from(bytes).toString("base64") };
    }),
  );
}

export interface Earlier {
  history: ChatHistoryTurn[];
  files: AskFileWeight[];
  projectId: string | null;
}

/**
 * The chat so far, as the model is given it: questions that were answered, and their files. A question whose answer
 * failed is left out, as if it had not been asked.
 */
export async function readChat(ctx: OrgContext, chatId: string): Promise<Earlier> {
  const [chat, messages, files, cards] = await Promise.all([
    ctx.supabase.from("ai_chats").select("id, project_id").eq("org_id", ctx.orgId).eq("id", chatId).maybeSingle(),
    ctx.supabase.from("ai_chat_messages").select("id, role, status, body").eq("org_id", ctx.orgId).eq("chat_id", chatId).order("seq").limit(400),
    ctx.supabase.from("ai_chat_files").select("message_id, path, name, content_type, size_bytes").eq("org_id", ctx.orgId).eq("chat_id", chatId).order("created_at"),
    ctx.supabase.from("ai_chat_actions").select("message_id, show, status, ticket_number, result").eq("org_id", ctx.orgId).eq("chat_id", chatId).order("seq"),
  ]);
  const failed = chat.error ?? messages.error ?? files.error ?? cards.error;
  if (failed) throw new AppError("INTERNAL_ERROR", "Could not load the chat.", 500, failed.message);
  if (!chat.data) throw new AppError("NOT_FOUND", "That chat was not found. Start a new one.", 404);

  const rows = messages.data ?? [];
  const answered = new Set<string>();
  rows.forEach((m, i) => {
    const before = rows[i - 1];
    if (m.role === "assistant" && (m.status === "done" || m.status === "stopped") && m.body.trim() && before?.role === "user") {
      answered.add(before.id);
      answered.add(m.id);
    }
  });
  const kept = rows.filter((m) => answered.has(m.id));
  const attached = (files.data ?? []).filter((f) => answered.has(f.message_id));
  const loaded = await Promise.all(
    attached.map(async (f): Promise<{ messageId: string; file: ChatAttachment }> => ({
      messageId: f.message_id,
      file: { name: f.name, contentType: f.content_type, base64: Buffer.from(await readObject(f.path)).toString("base64") },
    })),
  );
  // how each card of an earlier answer stands, so nothing is suggested twice or claimed as done
  const notes = (messageId: string) => {
    const mine = (cards.data ?? []).filter((c) => c.message_id === messageId);
    return askCardNotes(mine.map((c) => askCardNote(c.status as AskActionStatus, (c.show as unknown as AskCard).title, c.ticket_number, c.result?.text)));
  };
  return {
    projectId: chat.data.project_id,
    history: kept.map((m) => ({ role: m.role, text: m.body + notes(m.id), files: loaded.filter((l) => l.messageId === m.id).map((l) => l.file) })),
    files: attached.map((f) => ({ contentType: f.content_type, size: f.size_bytes })),
  };
}

// ---- the record ----------------------------------------------------------------------------------------------------
const REFUSALS: Record<string, [ConstructorParameters<typeof AppError>[0], string, number]> = {
  VIEWER: ["FORBIDDEN", "Viewers cannot use Ask AI. An owner or admin can change your role in Team & access.", 403],
  NOT_MEMBER: ["FORBIDDEN", "Your access to this workspace is not active.", 403],
  MODEL_NOT_ALLOWED: ["FORBIDDEN", "Your workspace does not allow that model. Choose another.", 403],
  NOT_FOUND: ["NOT_FOUND", "That chat or project was not found. Start a new chat.", 404],
  DAILY_LIMIT: ["RATE_LIMITED", `You have reached today's limit of ${ASK_LIMITS.maxAnswersPerDay} questions. Try again tomorrow.`, 429],
  BUSY: ["VALIDATION_ERROR", "An answer is still being written. Wait for it, or stop it.", 409],
  CHAT_FILES_FULL: ["VALIDATION_ERROR", `A chat can hold ${ASK_LIMITS.maxFilesPerChat} files. Start a new chat.`, 400],
  TOO_MANY_FILES: ["VALIDATION_ERROR", `Attach ${ASK_LIMITS.maxFiles} files at most.`, 400],
  BAD_FILE: ["VALIDATION_ERROR", "That file could not be attached. Please attach it again.", 400],
  BAD_QUESTION: ["VALIDATION_ERROR", "Please type a shorter question.", 400],
};

export function askError(message: string): AppError | null {
  const known = Object.entries(REFUSALS).find(([code]) => new RegExp(`(^|\\s)${code}\\b`).test(message))?.[1];
  return known ? new AppError(...known) : null;
}

export function askStore(
  who: { orgId: string; userId: string; brandId: string | null },
  input: AskSend,
  files: NewFile[],
  creditsPerUsd: number,
  onError: (what: string, detail: string) => void,
): AskStore & { held(): number } {
  const db = () => createAdminClient();
  let held = 0;
  return {
    /** What was set aside for this answer, once it has begun. */
    held: () => held,
    async open(hold) {
      const { data, error } = await db().rpc("ai_chat_start", {
        p_org: who.orgId,
        p_user: who.userId,
        p_chat: input.chatId ?? null,
        p_brand: who.brandId,
        p_project: input.chatId ? null : (input.projectId ?? null),
        p_model: input.model,
        p_level: input.level,
        p_body: input.message,
        p_files: files.map((f) => ({ path: f.path, name: f.name, contentType: f.contentType, size: f.size })),
        p_hold: hold,
        p_daily_limit: ASK_LIMITS.maxAnswersPerDay,
        p_chat_file_limit: ASK_LIMITS.maxFilesPerChat,
      });
      const row = data?.[0];
      // ledger refusals (no credits, billing hold) keep their own words: the caller turns them into a message
      if (error || !row) throw askError(error?.message ?? "") ?? new Error(error?.message ?? "no row");
      held = hold;
      return { chatId: row.chat_id, answerId: row.answer_id };
    },
    async close(answerId, o) {
      // the cards are saved while the answer is still being written; a failed answer keeps none
      let body = o.body;
      if (o.status !== "failed" && o.proposals.length) {
        const saved = await db().rpc("ai_chat_actions_add", { p_answer: answerId, p_actions: o.proposals.map((p) => ({ kind: p.kind, params: p.params, show: p.show })) });
        if (saved.error) {
          onError("the cards could not be saved", saved.error.message);
          body = `${body}\n\n_The card could not be saved. Please ask again._`;
        }
      }
      const { data, error } = await db().rpc("ai_chat_finish", {
        p_answer: answerId,
        p_status: o.status,
        p_body: body,
        p_problem: o.problem,
        p_lookups: o.lookups.map((s) => ({ label: s.label, href: s.href })),
        p_input: o.tokens.input,
        p_cached: o.tokens.cached,
        p_write: o.tokens.write,
        p_output: o.tokens.output,
        p_cost: o.costUsd,
        p_credits_per_usd: creditsPerUsd,
      });
      if (error) throw new AppError("INTERNAL_ERROR", "The answer could not be saved. Any credits held for it will be returned.", 500, error.message);
      return data ?? 0;
    },
    async stopRequested(answerId) {
      const { data, error } = await db().from("ai_chat_messages").select("stop_requested").eq("id", answerId).maybeSingle();
      if (error) throw new Error(error.message);
      return data?.stop_requested === true;
    },
  };
}
