/**
 * The brand's own public profiles that the intelligence report reads. Pure helpers, shared by the screen (what it will
 * read and what it costs) and the worker (what it actually reads). Addresses are customer input: only the platform's own
 * host is ever sent to the data service.
 */
import { CREDIT_DEFAULTS } from "./constants";
import { ESTIMATED_CREDITS } from "./queues";
import { SCRAPE_PRICE_USD, type ScrapeModel } from "./scraping";

export const SOCIAL_PROFILE_PLATFORMS = ["instagram", "facebook", "linkedin", "youtube", "twitter"] as const;
export type SocialProfilePlatform = (typeof SOCIAL_PROFILE_PLATFORMS)[number];

export const SOCIAL_PROFILE_LABELS: Record<SocialProfilePlatform, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  twitter: "X",
};

/** How many recent posts or videos are read per profile. */
export const SOCIAL_READ_LIMITS = { facebookPosts: 8, linkedinPosts: 10, youtubeVideos: 6, youtubeShorts: 4, xPosts: 20 } as const;

const HOSTS: Record<SocialProfilePlatform, readonly string[]> = {
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com"],
  linkedin: ["linkedin.com"],
  youtube: ["youtube.com"],
  twitter: ["x.com", "twitter.com"],
};

/** The profile address in a safe, normal form, or null when it is not a profile page of that platform. */
export function profileUrl(platform: SocialProfilePlatform, raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value || value.length > 300) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m|web|in|uk)\./, "");
  if (!HOSTS[platform].includes(host)) return null;

  const path = url.pathname.replace(/\/+$/, "");
  if (platform === "facebook" && path === "/profile.php") {
    const id = url.searchParams.get("id") ?? "";
    return /^\d{5,25}$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : null;
  }
  if (!path) return null;
  // A company (or school or showcase) page: a person's own /in/ page is not read.
  if (platform === "linkedin" && !/^\/(company|school|showcase)\/[^/]+/.test(path)) return null;
  if (platform === "twitter" && !/^\/[A-Za-z0-9_]{1,15}$/.test(path)) return null;
  const canonical = platform === "twitter" ? "x.com" : `www.${HOSTS[platform][0]}`;
  return `https://${canonical}${path}`;
}

/** The handle in an X address. */
export function xHandle(url: string): string | null {
  return /^https:\/\/x\.com\/([A-Za-z0-9_]{1,15})$/.exec(url)?.[1] ?? null;
}

/** What one read of each profile is billed as, at most. */
const READ_UNITS: Record<SocialProfilePlatform, readonly (readonly [ScrapeModel, number])[]> = {
  instagram: [["apify/instagram", 1]],
  facebook: [["apify/facebook-page", 1], ["apify/facebook-post", SOCIAL_READ_LIMITS.facebookPosts]],
  linkedin: [["apify/linkedin-company", 1], ["apify/linkedin", SOCIAL_READ_LIMITS.linkedinPosts]],
  youtube: [["apify/youtube", SOCIAL_READ_LIMITS.youtubeVideos + SOCIAL_READ_LIMITS.youtubeShorts]],
  twitter: [["apify/x-profile", 1]],
};

export function socialProfileUsd(platform: SocialProfilePlatform): number {
  const total = READ_UNITS[platform].reduce((sum, [model, units]) => sum + SCRAPE_PRICE_USD[model] * units, 0);
  return Math.round(total * 1e6) / 1e6;
}

/** The platforms with a usable profile address. */
export function readablePlatforms(urls: Record<string, unknown> | null | undefined): SocialProfilePlatform[] {
  return SOCIAL_PROFILE_PLATFORMS.filter((p) => {
    const v = urls?.[p];
    return typeof v === "string" && profileUrl(p, v) !== null;
  });
}

/** Shown before the report is started: the writing, plus reading each connected profile. */
export function estimateIntelligenceCredits(urls: Record<string, unknown> | null | undefined): number {
  const platforms = readablePlatforms(urls);
  const usd = platforms.reduce((sum, p) => sum + socialProfileUsd(p), 0);
  // YouTube and X sections are only written when there is something to read.
  const extraSections = platforms.filter((p) => p === "youtube" || p === "twitter").length;
  return (ESTIMATED_CREDITS["intelligence.generate"] ?? 8) + extraSections + (usd > 0 ? Math.ceil(Math.round(usd * CREDIT_DEFAULTS.CREDITS_PER_USD * 1e4) / 1e4) : 0);
}
