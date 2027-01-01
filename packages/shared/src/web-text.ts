import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AppError } from "./errors";
import { isPrivateAddress } from "./net-guard";

/**
 * Server code only: import as "@growth-os/shared/src/web-text".
 * Fetching a web page for a customer-supplied address is an SSRF risk: an attacker could point us at our own
 * network or cloud metadata. So: http(s) only, no credentials in the address, the host must resolve ONLY to
 * public addresses (checked on every redirect hop), a few redirects at most, a timeout, and a size cap.
 */

const MAX_REDIRECTS = 4;
const MAX_BYTES = 300_000;
const MAX_TEXT = 50_000;
const TIMEOUT_MS = 10_000;

export interface FetchDeps {
  fetch: (url: string, init: { redirect: "manual"; signal: AbortSignal; headers: Record<string, string>; method?: string; body?: string }) => Promise<Response>;
  resolve: (host: string) => Promise<string[]>;
}

export const defaultFetchDeps: FetchDeps = {
  fetch: (url, init) => fetch(url, init),
  resolve: async (host) => (await lookup(host, { all: true })).map((r) => r.address),
};

const refuse = () => new AppError("VALIDATION_ERROR", "That web address is not allowed.", 400);

async function assertPublic(url: URL, d: FetchDeps) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw refuse();
  if (url.username || url.password) throw refuse();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) throw refuse();
  const addresses = isIP(host) ? [host] : await d.resolve(host);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw refuse();
}

/**
 * Removes everything from each `open` to the next `close`. Written as one walk through the page: a pattern that looks
 * for the end again from every start takes minutes on a broken page, and holds up everything else on the server.
 */
function without(html: string, open: RegExp, close: (found: RegExpExecArray) => string): string {
  const starts = new RegExp(open.source, "gi");
  const ends = new Map<string, RegExp | null>();
  const kept: string[] = [];
  let from = 0;
  for (let m = starts.exec(html); m; m = starts.exec(html)) {
    const end = close(m).toLowerCase();
    if (!ends.has(end)) ends.set(end, new RegExp(end, "gi"));
    const find = ends.get(end);
    if (!find) continue; // there is no such end further on
    find.lastIndex = starts.lastIndex;
    const stop = find.exec(html);
    if (!stop) {
      ends.set(end, null);
      continue;
    }
    kept.push(html.slice(from, m.index));
    from = find.lastIndex;
    starts.lastIndex = from;
  }
  return kept.length ? [...kept, html.slice(from)].join(" ") : html;
}

/** Plain text from HTML: scripts, styles, comments and tags removed, entities decoded, whitespace collapsed. */
export function htmlToText(html: string): string {
  const noComments = without(html, /<!--/, () => "-->");
  const noCode = without(noComments, /<(script|style|noscript|svg|template)/, (m) => `</${m[1]}>`);
  return without(noCode, /<(?=[^>])/, () => ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

async function readCapped(res: Response, maxBytes: number = MAX_BYTES): Promise<string> {
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.length;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks).subarray(0, maxBytes));
}

interface BodyOptions {
  maxBytes: number;
  /** Substrings of an allowed content-type. */
  types: string[];
  accept: string;
  typeMessage: string;
}

async function fetchBody(address: string, d: FetchDeps, o: BodyOptions): Promise<{ body: string; type: string; url: string }> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new AppError("VALIDATION_ERROR", "That web address is not valid.", 400);
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url, d);
    let res: Response;
    try {
      res = await d.fetch(url.toString(), { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": "GrowthOS-Analyzer/1.0", accept: o.accept } });
    } catch {
      throw new AppError("PROVIDER_ERROR", "We could not reach that website.", 502);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new AppError("PROVIDER_ERROR", "The website redirected without saying where.", 502);
      try {
        url = new URL(loc, url);
      } catch {
        throw refuse();
      }
      continue;
    }
    if (!res.ok) throw new AppError("PROVIDER_ERROR", `We could not read that website (it answered ${res.status}).`, 502);
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!o.types.some((t) => type.includes(t))) throw new AppError("VALIDATION_ERROR", o.typeMessage, 400);
    return { body: await readCapped(res, o.maxBytes), type, url: url.toString() };
  }
  throw new AppError("PROVIDER_ERROR", "The website redirected too many times.", 502);
}

export async function fetchPageText(address: string, d: FetchDeps = defaultFetchDeps): Promise<string> {
  const { body, type } = await fetchBody(address, d, { maxBytes: MAX_BYTES, types: ["text/html", "text/plain"], accept: "text/html,text/plain", typeMessage: "That address is not a text or HTML page." });
  const text = type.includes("text/html") ? htmlToText(body) : body.replace(/\s+/g, " ").trim();
  return text.slice(0, MAX_TEXT);
}

export interface WebPage {
  /** Where the page really was, after any redirects. */
  url: string;
  title: string;
  description: string;
  text: string;
  /** Every link on the page as a full address (mailto: and tel: included), in order, each once. */
  links: string[];
}

const MAX_LINKS = 400;

/** The words and links of a page. Tags are matched with a length limit, so a broken page cannot keep the server busy. */
export function parsePage(html: string, url: string): WebPage {
  const attr = (tag: string, name: string) => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
    return m ? htmlToText(m[1] ?? m[2] ?? m[3] ?? "") : "";
  };
  const links = new Set<string>();
  for (const m of html.matchAll(/<a\s([^<>]{1,2000})>/gi)) {
    if (links.size >= MAX_LINKS) break;
    const href = attr(m[1]!, "href");
    if (!href || href.startsWith("#")) continue;
    try {
      const to = new URL(href, url);
      if (["https:", "http:", "mailto:", "tel:"].includes(to.protocol)) links.add(to.toString().slice(0, 500));
    } catch {
      // not an address
    }
  }
  let description = "";
  for (const m of html.matchAll(/<meta\s([^<>]{1,2000})>/gi)) {
    if (!/^(og:)?description$/i.test(attr(m[1]!, "name") || attr(m[1]!, "property"))) continue;
    description = attr(m[1]!, "content").slice(0, 500);
    if (description) break;
  }
  return { url, title: htmlToText(/<title[^>]{0,200}>([^<]{0,500})/i.exec(html)?.[1] ?? "").slice(0, 300), description, text: htmlToText(html).slice(0, MAX_TEXT), links: [...links] };
}

/** A web page with its links, with the same protections as page fetching. */
export async function fetchPage(address: string, d: FetchDeps = defaultFetchDeps): Promise<WebPage> {
  const { body, url } = await fetchBody(address, d, { maxBytes: MAX_BYTES, types: ["text/html"], accept: "text/html", typeMessage: "That address is not a web page." });
  return parsePage(body, url);
}

/** A feed (RSS or Atom) as raw XML, with the same protections as page fetching. */
export async function fetchRawText(address: string, d: FetchDeps = defaultFetchDeps, maxBytes = 1_000_000): Promise<string> {
  const { body } = await fetchBody(address, d, { maxBytes, types: ["xml", "text/plain", "text/html"], accept: "application/rss+xml,application/atom+xml,application/xml,text/xml", typeMessage: "That address is not an XML feed." });
  return body;
}

/** A small JSON document at a fixed https address, with the same protections as page fetching, and no redirects. */
export async function fetchPublicJson(address: string, d: FetchDeps = defaultFetchDeps, maxBytes = 64_000): Promise<unknown> {
  const url = new URL(address);
  if (url.protocol !== "https:") throw refuse();
  await assertPublic(url, d);
  const res = await d.fetch(url.toString(), { redirect: "manual", signal: AbortSignal.timeout(5_000), headers: { "user-agent": "GrowthOS-Connect/1.0", accept: "application/json" } });
  if (!res.ok || !(res.headers.get("content-type") ?? "").toLowerCase().includes("json")) throw new AppError("PROVIDER_ERROR", "That address did not answer with a JSON document.", 502);
  return JSON.parse(await readCapped(res, maxBytes));
}

/**
 * POST JSON to a customer-supplied address (a Slack or webhook target). https only, public addresses only, and redirects are
 * NOT followed. Returns the outcome instead of throwing for an unreachable or failing endpoint.
 */
export async function safePostJson(address: string, payload: unknown, d: FetchDeps = defaultFetchDeps): Promise<{ ok: boolean; status: number }> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new AppError("VALIDATION_ERROR", "That web address is not valid.", 400);
  }
  if (url.protocol !== "https:") throw refuse();
  await assertPublic(url, d);
  try {
    const res = await d.fetch(url.toString(), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: { "content-type": "application/json", "user-agent": "GrowthOS-Alerts/1.0" },
      body: JSON.stringify(payload),
    });
    await res.body?.cancel().catch(() => undefined);
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
