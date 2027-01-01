import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createClient as supabaseClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { AppError, isDocumentId, readClientDocument, readRegistration, type AiAppClient } from "@growth-os/shared";
import { fetchPublicJson } from "@growth-os/shared/src/web-text";
import type { Database } from "@growth-os/db";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

export const appUrl = (): string => (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
/** The one address an AI app is given. Its keys open this and nothing else. */
export const mcpUrl = (): string => `${appUrl()}/mcp`;

export const hashKey = (key: string): string => createHash("sha256").update(key).digest("hex");
export const newKey = (kind: "code" | "access" | "refresh"): string => `gos_${kind}_${randomBytes(32).toString("base64url")}`;
export const challengeOf = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

// ---- who the app is ------------------------------------------------------------------------------------------------------------
/*
 * An app that registers itself gets an id that carries what it registered, signed by us. So nothing is stored for a stranger, and
 * nobody can fill a table. The key is made from a server secret: when that changes, apps simply register again.
 */
function sign(body: string): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("SUPABASE_SERVICE_ROLE_KEY must be set.");
  return createHmac("sha256", createHmac("sha256", secret).update("growth-os ai app registration v1").digest()).update(body).digest("base64url");
}

export function registerClient(raw: unknown): AiAppClient | null {
  const r = readRegistration(raw);
  if (!r) return null;
  const body = Buffer.from(JSON.stringify({ client_name: r.name, redirect_uris: r.redirects })).toString("base64url");
  const id = `gos.${body}.${sign(body)}`;
  return id.length <= 4000 ? { ...r, id } : null;
}

const documents = new Map<string, { client: AiAppClient; until: number }>();

/** The app behind an id: signed by us, or the document at its own address. Null when it is neither. */
export async function clientFor(id: string): Promise<AiAppClient | null> {
  if (id.startsWith("gos.")) {
    const [, body = "", mark = ""] = id.split(".");
    const [a, b] = [Buffer.from(sign(body)), Buffer.from(mark)];
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const r = readRegistration(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    return r && { ...r, id };
  }
  if (!isDocumentId(id)) return null;
  const known = documents.get(id);
  if (known && known.until > Date.now()) return known.client;
  const client = readClientDocument(id, await fetchPublicJson(id).catch(() => null));
  if (client) {
    if (documents.size > 200) documents.clear();
    documents.set(id, { client, until: Date.now() + 5 * 60_000 });
  }
  return client;
}

// ---- the person's database sign-in, for the app's calls ------------------------------------------------------------------------------
const bare = () => supabaseClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const sessionId = (s: Session): string => (JSON.parse(Buffer.from(s.access_token.split(".")[1]!, "base64url").toString("utf8")) as { session_id: string }).session_id;
const FRESH_MS = 5 * 60_000;

async function keep(connectionId: string, s: Session): Promise<Session> {
  const { error } = await createAdminClient().rpc("ai_app_session_save", { p_connection: connectionId, p_session: JSON.stringify(s), p_session_id: sessionId(s) });
  if (error) throw new Error(`could not keep the app's sign-in: ${error.message}`);
  return s;
}

const making = new Map<string, Promise<Session>>();

/**
 * A sign-in of its own for this connection, made by the server for the person who allowed it. It stays on the server (encrypted in
 * the database), so the app never holds anything that opens the database, and it ends with the connection.
 */
export function signInFor(connectionId: string, userId: string): Promise<Session> {
  // A new one-time code cancels the one before it, so calls that arrive together share one. Another server may still be a moment
  // ahead: then it is tried once more.
  const busy = making.get(connectionId);
  if (busy) return busy;
  const work = makeSignIn(connectionId, userId)
    .catch((e: unknown) => (e instanceof AppError ? Promise.reject(e) : makeSignIn(connectionId, userId)))
    .finally(() => making.delete(connectionId));
  making.set(connectionId, work);
  return work;
}

async function makeSignIn(connectionId: string, userId: string): Promise<Session> {
  const admin = createAdminClient();
  const person = await admin.auth.admin.getUserById(userId);
  const email = person.data.user?.email;
  if (person.error || !email) throw new AppError("UNAUTHORIZED", "That account could not be found.", 401);
  // Makes a one-time code without sending an email, and uses it at once.
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw new Error(`no sign-in for the app: ${link.error.message}`);
  const { data, error } = await bare().auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
  if (error || !data.session || data.session.user.id !== userId) throw new Error(`no sign-in for the app: ${error?.message ?? "no session"}`);
  return keep(connectionId, data.session);
}

const opening = new Map<string, Promise<Session>>();

async function currentSession(c: { connection_id: string; user_id: string; session: string | null }): Promise<Session> {
  const kept = c.session ? (JSON.parse(c.session) as Session) : null;
  if (kept && (kept.expires_at ?? 0) * 1000 > Date.now() + FRESH_MS) return kept;
  // Several calls may arrive at once: one of them renews.
  const busy = opening.get(c.connection_id);
  if (busy) return busy;
  const work = (async () => {
    if (kept) {
      const { data } = await bare().auth.refreshSession({ refresh_token: kept.refresh_token });
      if (data.session) return keep(c.connection_id, data.session);
    }
    // Signed out everywhere, or renewed by another server a moment ago. The person's permission for the app still stands.
    return signInFor(c.connection_id, c.user_id);
  })().finally(() => opening.delete(c.connection_id));
  opening.set(c.connection_id, work);
  return work;
}

/**
 * A database client that is this person, with the database's own rules on everything it does. Signing out of Growth OS ends every
 * sign-in of a person, this one too, before its time is up. The app was not removed by that, so it gets a new one.
 */
export async function clientAs(c: { connection_id: string; user_id: string; session: string | null }): Promise<SupabaseClient<Database>> {
  const client = clientWith(await currentSession(c));
  const { data, error } = await client.auth.getUser();
  if (data.user?.id === c.user_id) return client;
  if (error && error.status !== undefined && error.status >= 500) throw new Error(`the app's sign-in could not be checked: ${error.message}`);
  return clientWith(await signInFor(c.connection_id, c.user_id));
}

function clientWith(session: Session): SupabaseClient<Database> {
  return supabaseClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "seat", storage: { getItem: () => JSON.stringify(session), setItem: () => undefined, removeItem: () => undefined } },
  });
}
