// Growth OS from other AI apps (Claude and others), over the Model Context Protocol. What each right means, and the rules for
// letting an app in. The keys, and who they belong to, are in the database (migration 20270102000075).
import { z } from "zod";
import { isJourneyAction, type AskActionKind } from "./ask-actions";

export type AiAppRights = "look" | "prepare" | "act";

export const AI_APP_RIGHTS: readonly { id: AiAppRights; label: string; text: string }[] = [
  { id: "look", label: "Look things up", text: "It can read what you can read: plans, posts, tasks and results. It changes nothing." },
  { id: "prepare", label: "Look things up and prepare steps", text: "It can also prepare steps, such as a plan or a task. Nothing happens until you press the button in Growth OS." },
  { id: "act", label: "Carry out steps when I say yes", text: "It can also do everyday steps itself, and they can use credits. Anything that goes public, repeats by itself or approves a plan still needs your button here." },
];
export const aiAppRights = (id: string) => AI_APP_RIGHTS.find((r) => r.id === id) ?? AI_APP_RIGHTS[0]!;

/** Steps an app may never carry out itself. The database keeps the same list (ai_app_step_take). */
export const stepNeedsButton = (kind: AskActionKind, params: Record<string, unknown>): boolean => kind === "schedule_posts" || kind === "repeat_plans" || (kind === "make_posts" && params.approve !== false);
export const stepSpends = (kind: AskActionKind): boolean => isJourneyAction(kind) && kind !== "save_business" && kind !== "schedule_posts";

/** Keys: an hour, then renewed. The database holds the same times. */
export const AI_APP_KEY_SECONDS = 3600;
export const AI_APP_SCOPE = "growth_os";

// ---- who is asking ---------------------------------------------------------------------------------------------------------
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const parse = (v: string): URL | null => {
  try {
    return new URL(v);
  } catch {
    return null;
  }
};
export const isLoopback = (address: string): boolean => LOOPBACK.has(parse(address)?.hostname ?? "");

/** Where a person may be sent back to: an https address, or a program on their own computer. */
export function usableRedirect(address: string): boolean {
  const u = parse(address);
  if (!u || u.hash || u.username || u.password || address.length > 2000) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname));
}

/** The address must be one the app registered, letter for letter. On one's own computer the port may differ (RFC 8252). */
export function redirectAllowed(registered: readonly string[], given: string): boolean {
  if (!usableRedirect(given)) return false;
  if (registered.includes(given)) return true;
  const g = new URL(given);
  if (!LOOPBACK.has(g.hostname)) return false;
  return registered.some((r) => {
    const u = parse(r);
    return Boolean(u && u.protocol === g.protocol && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search);
  });
}

export interface AiAppClient {
  id: string;
  name: string;
  /** The address it can be held to: of its own document, or where it is sent back to. Its name is only what it says. */
  host: string;
  redirects: string[];
}

const words = z.string().transform((v) => v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/g, "").trim().slice(0, 80));
const registration = z.object({ client_name: words.optional(), redirect_uris: z.array(z.string()).min(1).max(10), token_endpoint_auth_method: z.string().optional() });
export const clientHost = (redirects: readonly string[]): string => (isLoopback(redirects[0]!) ? "a program on this computer" : new URL(redirects[0]!).hostname);

/** What an app sends to register itself. Null when it cannot be accepted. */
export function readRegistration(raw: unknown): Omit<AiAppClient, "id"> | null {
  const r = registration.safeParse(raw);
  if (!r.success || !r.data.redirect_uris.every(usableRedirect)) return null;
  const host = clientHost(r.data.redirect_uris);
  return { name: r.data.client_name || host, host, redirects: r.data.redirect_uris };
}

/** An app that is known by the address of its own document: that address is its id. */
export const isDocumentId = (id: string): boolean => {
  const u = parse(id);
  return Boolean(u && u.protocol === "https:" && u.pathname.length > 1 && !u.hash && !u.username && !u.password && id.length <= 500);
};
export function readClientDocument(id: string, raw: unknown): AiAppClient | null {
  if (!isDocumentId(id) || (raw as { client_id?: unknown } | null)?.client_id !== id) return null;
  const r = readRegistration(raw);
  return r && { ...r, id, host: new URL(id).hostname };
}

// ---- what is asked when connecting -------------------------------------------------------------------------------------------
export const connectSchema = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(4000),
  redirect_uri: z.string().min(1).max(2000),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(2000).optional(),
  resource: z.string().max(500).optional(),
});
export type ConnectRequest = z.infer<typeof connectSchema>;

/** The address to send the person back to, with the answer in it. */
export function backTo(redirect: string, answer: Record<string, string | undefined>): string {
  const u = new URL(redirect);
  for (const [k, v] of Object.entries(answer)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

// ---- answers -----------------------------------------------------------------------------------------------------------------
/** Our lookups give addresses inside the app ("/review"). Outside it they need the whole address. */
export function withFullLinks<T>(value: T, base: string): T {
  const root = base.replace(/\/$/, "");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return /^\/[a-z][\w\-/?=&.#]*$/i.test(v) ? root + v : v.replace(/\((\/[a-z][\w\-/?=&.#]*)\)/gi, (_, p: string) => `(${root}${p})`);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
