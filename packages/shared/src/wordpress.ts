import { z } from "zod";
import { AppError } from "./errors";
import { UnreachableError, safeRequest, type SafeFetch, type SafeRequest, type SafeResponse } from "./net-guard";
import { wpPlain, wpText } from "./blog-blocks-wp";

/**
 * Talking to a customer's WordPress through its own REST interface, signed in with an "application password": a separate
 * password the customer makes for us and can take back at any time. Server code only; import as
 * "@growth-os/shared/src/wordpress". Answers come from someone else's server, so each one is checked before it is used.
 */

/** What went wrong, for the caller to act on. The message is written for the customer. */
export type WpProblem =
  | "login" // connect it again
  | "down" // trying later may help
  | "gone" // the thing itself is no longer there
  | "refused";
export class WordPressError extends AppError {
  constructor(
    public readonly problem: WpProblem,
    message: string,
    /** For the log: the website's own code and status, never its text or our password. */
    detail?: string,
    /** The one it clashes with, when something by that name is already there. */
    readonly existingId?: number,
  ) {
    super("PROVIDER_ERROR", message, 502, detail);
    this.name = "WordPressError";
  }
}

export interface WpSite {
  name: string;
  url: string;
  apiUrl: string;
  adminUrl: string;
}
export interface WpLogin {
  apiUrl: string;
  login: string;
  secret: string;
}

const APP_NAME = "Growth OS";
/** Marks our passwords in the customer's WordPress. Fixed for good: changing it makes us look like another app. */
const APP_ID = "5b0c7f0e-3c5b-4a9e-9b53-6f1d7a2c8e41";

const https = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
};

function json(res: SafeResponse): unknown {
  try {
    return JSON.parse(res.body.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

/** An address inside the interface. Websites without readable addresses carry the path in ?rest_route= instead. */
export function wpRoute(apiUrl: string, path: string, query: Record<string, string> = {}): string {
  const url = new URL(apiUrl);
  if (url.searchParams.has("rest_route")) url.searchParams.set("rest_route", `/${path}`);
  else url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url.href;
}

/** What people type: "example.com", "http://example.com/", "https://example.com/blog/wp-admin/". */
export function siteAddress(typed: string): string {
  const bare = typed.trim().replace(/^https?:\/\//i, "");
  try {
    const url = new URL(`https://${bare}`);
    if (!url.hostname.includes(".") || url.username || url.password) throw new Error();
    url.search = "";
    url.hash = "";
    url.pathname = url.pathname.replace(/\/wp-(admin|login\.php|json).*$/i, "").replace(/\/+$/, "") || "/";
    return url.href;
  } catch {
    throw new AppError("VALIDATION_ERROR", "That is not a web address. Type it like example.com.", 400);
  }
}

const UNREACHABLE = "The website could not be reached. Check the address and that it opens with https.";

async function follow(fetch: SafeFetch, address: string): Promise<{ url: string; res: SafeResponse }> {
  let url = address;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, { headers: { accept: "text/html,application/json" } });
    const to = res.status >= 300 && res.status < 400 ? res.headers.location : undefined;
    if (!to) return { url, res };
    url = new URL(to, url).href;
  }
  throw new WordPressError("refused", "The website keeps sending us to another address. Type the address you see in the browser.");
}

/** Find a website's WordPress interface from the address someone typed, and check that we can sign in to it. */
export async function findWordPress(typed: string, fetch: SafeFetch = safeRequest): Promise<WpSite> {
  const address = siteAddress(typed);
  let page: { url: string; res: SafeResponse };
  try {
    page = await follow(fetch, address);
  } catch (e) {
    if (e instanceof UnreachableError) throw new WordPressError("down", UNREACHABLE, e.message);
    throw e;
  }

  const announced = https(/<([^>]+)>;\s*rel="https:\/\/api\.w\.org\/"/.exec(page.res.headers.link ?? "")?.[1]);
  const tries = [...new Set([announced, wpRoute(page.url.split(/[?#]/)[0]!, "wp-json/"), wpRoute(address, "wp-json/")].filter((x): x is string => x !== null))];
  for (const apiUrl of tries) {
    const res = await fetch(apiUrl, { headers: { accept: "application/json" }, maxBytes: 5_000_000 }).catch((e: unknown) => {
      if (e instanceof UnreachableError) return null;
      throw e;
    });
    const root = res?.status === 200 ? (json(res) as { name?: unknown; url?: unknown; home?: unknown; namespaces?: unknown; authentication?: Record<string, unknown> } | null) : null;
    if (!root || !Array.isArray(root.namespaces) || !root.namespaces.includes("wp/v2")) continue;
    const home = https(root.home) ?? https(root.url);
    const core = https(root.url) ?? home;
    if (!home || !core) throw new WordPressError("refused", "This WordPress uses an address without https. Switch the website to https first, then connect it.");
    if (!root.authentication?.["application-passwords"]) {
      throw new WordPressError("refused", "Application passwords are switched off on this WordPress, often by a security plugin. Switch them on there, then try again.");
    }
    const name = typeof root.name === "string" ? decode(root.name).trim().slice(0, 200) : "";
    return { name: name || new URL(home).hostname, url: home.replace(/\/+$/, ""), apiUrl, adminUrl: `${core.replace(/\/+$/, "")}/wp-admin/` };
  }
  throw new WordPressError("refused", "We could not find WordPress at that address. If the website does use it, its hosting or a security plugin may be blocking other apps.", `status ${page.res.status}`);
}

/** The page in the customer's WordPress that makes a password for us. It shows the password there, to copy: never in an address. */
export const authorizeUrl = (site: Pick<WpSite, "adminUrl">) => `${site.adminUrl}authorize-application.php?${new URLSearchParams({ app_name: APP_NAME, app_id: APP_ID })}`;

/** WordPress gives the same answer to a wrong password as to none at all, so both reasons are named. */
const NO_LOGIN =
  "WordPress did not accept the login. Check the username and paste the application password again. If both are right, the website's hosting may be removing them: ask it to allow the “Authorization” header.";

function problemOf(res: SafeResponse): WordPressError {
  const answer = json(res) as { code?: unknown; data?: { term_id?: unknown } } | null;
  const code = typeof answer?.code === "string" ? answer.code.slice(0, 80) : "";
  const detail = `status ${res.status}${code ? ` ${code}` : ""}`;
  if (res.status === 429 || res.status >= 500 || res.status === 408) return new WordPressError("down", "The website did not answer properly. It may be busy or being updated.", detail);
  if (code === "term_exists" && typeof answer?.data?.term_id === "number") return new WordPressError("refused", "That category is already there.", detail, answer.data.term_id);
  // "rest_cannot_..." with 401 means the same: a user without the right would get 403.
  if (res.status === 401) return new WordPressError("login", NO_LOGIN, detail);
  if (res.status === 404 || res.status === 410) return new WordPressError("gone", "That is no longer on the website.", detail);
  if (res.status === 413) return new WordPressError("refused", "The website does not accept a picture this large. Use a smaller one, or ask the hosting to raise the upload limit.", detail);
  if (res.status === 403) {
    return new WordPressError("refused", code ? "This WordPress user is not allowed to do that. Connect with an Author, Editor or Administrator." : "The website's hosting or a security plugin blocked us.", detail);
  }
  return new WordPressError("refused", "WordPress did not accept the post.", detail);
}

export type WpClient = ReturnType<typeof wordPressClient>;

const userShape = z.object({ id: z.number().int(), name: z.string(), capabilities: z.record(z.unknown()).default({}) });
const pictureShape = z.object({ id: z.number().int().positive(), source_url: z.string() });
const postShape = z.object({ id: z.number().int().positive(), link: z.string().default(""), status: z.string().default("") });
const categoryShape = z.object({ id: z.number().int().positive(), name: z.string() });

/** Names come back with some characters written as codes ("Tips &amp; tricks"). */
const decode = (s: string) => s.replace(/&#0?39;|&#8217;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#0?38;|&amp;/g, "&");

export interface WpPostFields {
  title: string;
  slug: string;
  excerpt: string;
  /** Block markup, already safe. */
  content: string;
  coverId: number | null;
  categoryId: number | null;
  /** Left out, the post keeps whatever state it has there. */
  live: boolean;
}

export function wordPressClient(login: WpLogin, fetch: SafeFetch = safeRequest) {
  // WordPress shows the password in groups of four; the spaces do not belong to it.
  const authorization = `Basic ${Buffer.from(`${login.login}:${login.secret.replace(/\s+/g, "")}`, "utf8").toString("base64")}`;

  async function call<T>(shape: z.ZodType<T, z.ZodTypeDef, unknown>, path: string, init: SafeRequest & { query?: Record<string, string>; json?: object } = {}): Promise<T> {
    const { query, json: send, headers, ...rest } = init;
    let res: SafeResponse;
    try {
      res = await fetch(wpRoute(login.apiUrl, path, query), {
        timeoutMs: 30_000,
        maxBytes: 5_000_000,
        ...rest,
        headers: { accept: "application/json", authorization, ...(send ? { "content-type": "application/json" } : {}), ...headers },
        ...(send ? { body: JSON.stringify(send) } : {}),
      });
    } catch (e) {
      if (e instanceof UnreachableError) throw new WordPressError("down", "The website could not be reached.", e.message);
      throw e;
    }
    // A redirect would send the text somewhere we did not check. It means the address changed since it was connected.
    if (res.status >= 300 && res.status < 400) throw new WordPressError("login", "The website's address has changed. Connect it again.", `status ${res.status}`);
    if (res.status < 200 || res.status >= 300) throw problemOf(res);
    const parsed = shape.safeParse(json(res));
    if (!parsed.success) throw new WordPressError("down", "The website sent an answer we could not read.", `status ${res.status}`);
    return parsed.data;
  }

  return {
    /** Who the password belongs to. Refuses someone who could not publish a post with pictures. */
    async whoAmI(): Promise<{ name: string }> {
      const me = await call(userShape, "wp/v2/users/me", { query: { context: "edit" } });
      if (!["edit_posts", "publish_posts", "upload_files"].every((c) => me.capabilities[c])) {
        throw new WordPressError("refused", "This WordPress user cannot publish posts. Use an Author, Editor or Administrator.");
      }
      return { name: decode(me.name).slice(0, 200) };
    },

    /** Which of these pictures are still in the website's library, with their addresses. */
    async picturesStillThere(ids: number[]): Promise<Map<number, string>> {
      if (!ids.length) return new Map();
      const found: { id: number; source_url: string }[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        found.push(...(await call(z.array(pictureShape), "wp/v2/media", { query: { include: ids.slice(i, i + 100).join(","), per_page: "100", _fields: "id,source_url" } })));
      }
      return new Map(found.map((p) => [p.id, p.source_url]));
    },

    async addPicture(file: { name: string; type: string; bytes: Buffer; alt: string }): Promise<{ id: number; url: string }> {
      const p = await call(pictureShape, "wp/v2/media", {
        method: "POST",
        headers: { "content-type": file.type, "content-disposition": `attachment; filename="${file.name}"` },
        body: file.bytes,
        // the website makes its smaller sizes before it answers
        timeoutMs: 90_000,
      });
      const url = https(p.source_url);
      if (!url) throw new WordPressError("refused", "The website gave a picture an address without https.");
      if (file.alt.trim()) await call(z.unknown(), `wp/v2/media/${p.id}`, { method: "POST", json: { alt_text: file.alt.trim() } });
      return { id: p.id, url };
    },

    /** The category by name, made when it is missing. Null when this user may not make one: the post goes out without. */
    async category(name: string): Promise<number | null> {
      const wanted = name.trim().toLowerCase();
      const found = await call(z.array(categoryShape), "wp/v2/categories", { query: { search: wpPlain(name.trim()), per_page: "100", _fields: "id,name" } });
      const match = found.find((c) => decode(c.name).trim().toLowerCase() === wanted);
      if (match) return match.id;
      try {
        return (await call(categoryShape, "wp/v2/categories", { method: "POST", json: { name: wpPlain(name.trim()) } })).id;
      } catch (e) {
        if (e instanceof WordPressError && e.problem === "refused") return e.existingId ?? null;
        throw e;
      }
    },

    /**
     * A hidden, empty draft that carries our own mark. The post is written into it afterwards. If we stop in between, the
     * next try finds it by its mark, so a post is never on the website twice.
     */
    async startPost(mark: string, title: string): Promise<string> {
      const left = await call(z.array(postShape), "wp/v2/posts", { query: { search: mark, status: "draft", context: "edit", per_page: "1", _fields: "id,link,status" } });
      if (left[0]) return String(left[0].id);
      const made = await call(postShape, "wp/v2/posts", { method: "POST", json: { status: "draft", title: wpPlain(title), content: `<!-- ${mark} -->` } });
      return String(made.id);
    },

    async writePost(id: string, p: WpPostFields): Promise<{ url: string | null; live: boolean }> {
      const res = await call(postShape, `wp/v2/posts/${encodeURIComponent(id)}`, {
        method: "POST",
        timeoutMs: 60_000,
        json: {
          title: wpPlain(p.title),
          slug: p.slug,
          excerpt: wpText(p.excerpt),
          content: p.content,
          featured_media: p.coverId ?? 0,
          ...(p.categoryId ? { categories: [p.categoryId] } : {}),
          ...(p.live ? { status: "publish" } : {}),
        },
      });
      if (p.live && res.status !== "publish") throw new WordPressError("refused", "WordPress saved the post but did not make it public. Check it in WordPress.", `state ${res.status.slice(0, 40)}`);
      if (res.status === "trash") throw new WordPressError("gone", "That post is in the website's bin.");
      return { url: https(res.link), live: res.status === "publish" };
    },

    /** Takes our password back on the website itself. */
    async forgetUs(): Promise<void> {
      const own = await call(z.object({ uuid: z.string().uuid() }), "wp/v2/users/me/application-passwords/introspect");
      await call(z.unknown(), `wp/v2/users/me/application-passwords/${own.uuid}`, { method: "DELETE" });
    },
  };
}
