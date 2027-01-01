/**
 * The business profile: what can be taken from a website without an AI, what the AI found there, and how complete the
 * profile is. Pure rules, no network and no database.
 */
import { SOCIAL_PROFILE_PLATFORMS, profileUrl, type SocialProfilePlatform } from "./social-profiles";

/** The parts of the profile a website can tell us in words. The name people already typed is never one of them. */
export const WEBSITE_WORDS = [
  { key: "tagline", label: "Tagline", max: 300 },
  { key: "industry", label: "Industry", max: 120 },
  { key: "description", label: "What you do", max: 1500 },
  { key: "products_services", label: "Products and services", max: 1500 },
  { key: "target_audience", label: "Who buys it", max: 1000 },
  { key: "brand_voice_summary", label: "Brand voice", max: 300 },
] as const;
export type WebsiteWord = (typeof WEBSITE_WORDS)[number]["key"];
export type WebsiteWords = Record<WebsiteWord, string | null>;

export interface WebsiteDetails extends WebsiteWords {
  website: string;
  /** The pages that were read. */
  pages: string[];
  social_urls: Partial<Record<SocialProfilePlatform, string>>;
  contact_email: string | null;
  contact_phone: string | null;
}

/** Addresses on a social site that are not the company's own page: share buttons, single posts, tools. */
const NOT_A_PROFILE = /^\/(sharer|sharer\.php|share|intent|dialog|plugins|tr|hashtag|search|home|login|watch|playlist|embed|results|shorts|p|reel|reels|stories|explore|events|groups|posts|photo|photos|story\.php|permalink\.php|i|policies|privacy|help|legal|about)(\/|$)/i;

/** The company's own social pages among the links of its website: the first of each platform. */
export function socialLinks(links: readonly string[]): Partial<Record<SocialProfilePlatform, string>> {
  const found: Partial<Record<SocialProfilePlatform, string>> = {};
  for (const link of links) {
    for (const p of SOCIAL_PROFILE_PLATFORMS) {
      const url = found[p] ? null : profileUrl(p, link);
      if (url && !NOT_A_PROFILE.test(new URL(url).pathname)) found[p] = url;
    }
  }
  return found;
}

/** The first email address and phone number the website links to. */
export function contactLinks(links: readonly string[]): { email: string | null; phone: string | null } {
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s).trim();
    } catch {
      return "";
    }
  };
  let email: string | null = null;
  let phone: string | null = null;
  for (const link of links) {
    const mail = /^mailto:([^?]{3,200})/i.exec(link);
    if (!email && mail && /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/.test(decode(mail[1]!))) email = decode(mail[1]!);
    const tel = /^tel:([^?;]{5,40})/i.exec(link);
    if (!phone && tel && /^\+?[\d\s().-]{6,25}$/.test(decode(tel[1]!))) phone = decode(tel[1]!);
  }
  return { email, phone };
}

const TELLING = /(^|[/_-])(about|about-us|services?|products?|solutions?|what-we-do|who-we-are|our-story|company|pricing|offerings?)([/_.-]|$)/i;

/** Other pages of the same website that are likely to say what the company does, the shortest address first. */
export function pagesToRead(home: string, links: readonly string[], max = 2): string[] {
  const base = new URL(home);
  const host = (h: string) => h.toLowerCase().replace(/^www\./, "");
  const pages = new Map<string, string>();
  for (const link of links) {
    let url: URL;
    try {
      url = new URL(link, base);
    } catch {
      continue;
    }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.port !== base.port || host(url.hostname) !== host(base.hostname)) continue;
    const path = url.pathname.replace(/\/+$/, "");
    if (!path || path === base.pathname.replace(/\/+$/, "") || !TELLING.test(path) || /\.(pdf|jpe?g|png|gif|svg|webp|zip|mp4|docx?)$/i.test(path)) continue;
    if (!pages.has(path)) pages.set(path, `${url.origin}${url.pathname}`);
  }
  // One of each kind: three pages about services tell less than one about the company and one about its services.
  const kinds = new Set<string>();
  return [...pages]
    .sort(([a], [b]) => a.length - b.length || a.localeCompare(b))
    .filter(([path]) => {
      const kind = TELLING.exec(path)![2]!.toLowerCase().replace(/-us$|s$/g, "");
      return kinds.has(kind) ? false : Boolean(kinds.add(kind));
    })
    .slice(0, max)
    .map(([, url]) => url);
}

/** What a finished read left behind, checked again before it is shown or saved. Null when it is not that. */
export function websiteDetailsFrom(output: unknown): WebsiteDetails | null {
  if (!output || typeof output !== "object") return null;
  const o = output as Record<string, unknown>;
  if (typeof o.website !== "string") return null;
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const words = Object.fromEntries(WEBSITE_WORDS.map(({ key, max }) => [key, text(o[key], max)])) as WebsiteWords;
  const urls = (o.social_urls && typeof o.social_urls === "object" ? o.social_urls : {}) as Record<string, unknown>;
  return {
    ...words,
    website: o.website.slice(0, 500),
    pages: Array.isArray(o.pages) ? o.pages.filter((p): p is string => typeof p === "string").slice(0, 5) : [],
    social_urls: socialLinks(Object.values(urls).filter((u): u is string => typeof u === "string")),
    contact_email: text(o.contact_email, 200),
    contact_phone: text(o.contact_phone, 50),
  };
}

// ---- how complete a profile is ----

export interface ProfileFacts {
  description?: string | null;
  products_services?: string | null;
  target_audience?: string | null;
  goals?: string | null;
  brand_voice_summary?: string | null;
  website_url?: string | null;
  industry?: string | null;
  social_urls?: Record<string, string | undefined> | null;
  competitors: number;
  hasLogo: boolean;
}

export interface ProfilePart {
  id: string;
  label: string;
  /** What the AI does better with it. */
  why: string;
  points: number;
  done: boolean;
}

/** What makes the AI's work better, most important first. The points add up to 100. */
export function profileStrength(f: ProfileFacts): { score: number; label: string; parts: ProfilePart[]; next: ProfilePart | null } {
  const has = (v: string | null | undefined) => (v ?? "").trim().length >= 3;
  const part = (id: string, label: string, points: number, why: string, done: boolean): ProfilePart => ({ id, label, points, why, done });
  const parts = [
    part("description", "What you do", 20, "every post and plan starts from it", has(f.description)),
    part("products_services", "What you sell", 15, "posts can name real products", has(f.products_services)),
    part("target_audience", "Who buys it", 15, "posts speak to the right people", has(f.target_audience)),
    part("website_url", "Your website", 10, "the report reads it", has(f.website_url)),
    part("goals", "Your goals", 10, "plans aim at something", has(f.goals)),
    part("brand_voice_summary", "Your voice", 10, "posts sound like you", has(f.brand_voice_summary)),
    part("competitors", "A competitor", 10, "the report can compare you", f.competitors > 0),
    part("social_urls", "A social page", 5, "the report reads what you post", Object.values(f.social_urls ?? {}).some(has)),
    part("logo", "Your logo", 5, "pictures carry your brand", f.hasLogo),
  ];
  const score = parts.reduce((sum, p) => sum + (p.done ? p.points : 0), 0);
  return { score, label: score >= 85 ? "Strong" : score >= 50 ? "Good" : score > 0 ? "A start" : "Empty", parts, next: parts.find((p) => !p.done) ?? null };
}
