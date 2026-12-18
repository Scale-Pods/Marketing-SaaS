/** Small readers for scraped items. Everything here is untrusted data: check the type, cap the length. */
export type Item = Record<string, unknown>;

export const asItem = (v: unknown): Item => (v && typeof v === "object" ? (v as Item) : {});

export function text(v: unknown, max = 500): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Only http(s) links are kept. */
export function link(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  return /^https?:\/\/\S+$/i.test(s) ? s.slice(0, 1000) : null;
}

/** A real date, or null. "10 months ago" is not guessed at. */
export function isoDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Google Search returns one entry per result page, each holding the results. */
export function organicResults(pages: unknown[]): Item[] {
  return pages.flatMap((p) => {
    const r = asItem(p).organicResults;
    return Array.isArray(r) ? r.map(asItem) : [];
  });
}

/** A Reddit post's own page. */
export function redditLink(it: Item): string | null {
  const direct = link(it.url);
  if (direct) return direct;
  const path = typeof it.permalink === "string" ? it.permalink : "";
  return path.startsWith("/r/") ? link(`https://www.reddit.com${path}`) : link(path);
}

export const ACTORS = {
  reddit: "automation-lab/reddit-scraper",
  instagram: "apify/instagram-scraper",
  youtube: "streamers/youtube-scraper",
  googleSearch: "apify/google-search-scraper",
  googleTrends: "emreceylan/google-trends-scraper",
  tiktok: "clockworks/tiktok-scraper",
  twitter: "apidojo/tweet-scraper",
  linkedin: "harvestapi/linkedin-post-search",
} as const;

/** The ceiling Apify enforces on one run: double the estimate, never below 5 cents. */
export const ceiling = (estimateUsd: number) => Math.round(Math.max(0.05, estimateUsd * 2) * 1000) / 1000;
