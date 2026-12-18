/**
 * Reads the brand's own public profiles for the intelligence report and turns each into short plain text evidence.
 * Everything that comes back is untrusted scraped data: types are checked and lengths capped here, and the prompt
 * wraps it as data. Only the profile's own page and posts are read, never other people's comments.
 */
import {
  SOCIAL_PROFILE_LABELS,
  SOCIAL_READ_LIMITS,
  SCRAPE_PRICE_USD,
  profileUrl,
  xHandle,
  type ChargeSource,
  type SocialProfilePlatform,
} from "@growth-os/shared";
import { apifyClient, type RunActor } from "../apify/client";
import { asItem, ceiling, link, text, type Item } from "../apify/items";

export interface SocialReader {
  /** Plain text about the profile. Throws a readable error when it cannot be read. `charge` records what was returned. */
  read(platform: SocialProfilePlatform, url: string, charge: ChargeSource): Promise<string>;
}

export const PROFILE_ACTORS = {
  instagram: "apify/instagram-scraper",
  facebookPage: "apify/facebook-pages-scraper",
  facebookPosts: "apify/facebook-posts-scraper",
  linkedinCompany: "harvestapi/linkedin-company",
  linkedinPosts: "harvestapi/linkedin-company-posts",
  youtube: "streamers/youtube-scraper",
  x: "apidojo/twitter-scraper-lite",
} as const;

const list = (v: unknown): Item[] => (Array.isArray(v) ? v.map(asItem) : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const day = (v: unknown): string => {
  const t = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : "";
};
const strings = (v: unknown, max = 8): string => (Array.isArray(v) ? v.map((x) => text(typeof x === "string" ? x : asItem(x).name, 80)).filter(Boolean).slice(0, max).join(", ") : "");

/** "Label: value" lines, leaving out what is missing. */
const facts = (pairs: [string, unknown][]) =>
  pairs.flatMap(([k, v]) => (v === null || v === undefined || v === "" ? [] : [`${k}: ${String(v)}`])).join("\n");

/** One line per post: date, engagement, then its words. */
const post = (date: string, stats: [string, number | null][], words: string, extra = "") => {
  const s = stats.flatMap(([k, v]) => (v === null ? [] : [`${v} ${k}`])).join(", ");
  return `- ${[date, extra, s].filter(Boolean).join(" | ")}${words ? ` | ${words}` : ""}`;
};

function assemble(platform: SocialProfilePlatform, url: string, profile: string, posts: string[], note = ""): string {
  if (!profile && posts.length === 0) throw new Error(`Nothing readable was found on the ${SOCIAL_PROFILE_LABELS[platform]} page.`);
  return [
    `${SOCIAL_PROFILE_LABELS[platform]} page: ${url}`,
    `Read on ${new Date().toISOString().slice(0, 10)}.`,
    profile,
    posts.length ? `Recent posts, newest first (${posts.length} read, not the whole history):\n${posts.join("\n")}` : "No recent posts could be read.",
    note,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Items a scraper returns to say "nothing here" rather than failing. */
const usable = (items: unknown[]) => items.map(asItem).filter((it) => !it.error && !it.errorDescription && !it.noResults);

const limit = (model: keyof typeof SCRAPE_PRICE_USD, units: number) => ({ maxItems: units, maxChargeUsd: ceiling(SCRAPE_PRICE_USD[model] * units) });

export function apifySocialReader(run: RunActor): SocialReader {
  const readers: Record<SocialProfilePlatform, (url: string, charge: ChargeSource) => Promise<string>> = {
    async instagram(url, charge) {
      const [p] = usable(await run(PROFILE_ACTORS.instagram, { resultsType: "details", directUrls: [url], resultsLimit: 1 }, limit("apify/instagram", 1)));
      if (!p) throw new Error("The Instagram page could not be found, or it is not public.");
      await charge("apify/instagram", 1);
      const posts = list(p.latestPosts)
        .slice(0, 12)
        .map((x) => post(day(x.timestamp), [["likes", num(x.likesCount)], ["comments", num(x.commentsCount)], ["video views", num(x.videoViewCount)]], text(x.caption, 300), text(x.type, 20)));
      return assemble(
        "instagram",
        url,
        facts([["Name", text(p.fullName, 100)], ["Bio", text(p.biography, 400)], ["Followers", num(p.followersCount)], ["Following", num(p.followsCount)], ["Posts published", num(p.postsCount)], ["Category", text(p.businessCategoryName, 80)], ["Link in bio", link(p.externalUrl)], ["Private account", p.private === true ? "yes" : ""]]),
        posts,
      );
    },

    async facebook(url, charge) {
      const [page] = usable(await run(PROFILE_ACTORS.facebookPage, { startUrls: [{ url }] }, limit("apify/facebook-page", 1)));
      if (page) await charge("apify/facebook-page", 1);
      // The page details and the posts come from two searches: one failing still leaves the other.
      let posts: string[] = [];
      let note = "";
      try {
        const got = usable(await run(PROFILE_ACTORS.facebookPosts, { startUrls: [{ url }], resultsLimit: SOCIAL_READ_LIMITS.facebookPosts }, limit("apify/facebook-post", SOCIAL_READ_LIMITS.facebookPosts)));
        await charge("apify/facebook-post", got.length);
        posts = got.map((x) => post(day(x.time ?? x.timestamp), [["likes", num(x.likes)], ["comments", num(x.comments)], ["shares", num(x.shares)]], text(x.text, 300)));
      } catch (e) {
        if (!page) throw e;
        note = "Note: the recent posts could not be read this time.";
      }
      const p = page ?? {};
      return assemble(
        "facebook",
        url,
        facts([["Page name", text(p.title ?? p.pageName, 100)], ["About", text(p.intro, 400)], ["Categories", strings(p.categories)], ["Followers", num(p.followers)], ["Page likes", num(p.likes)], ["Website on page", text(p.website, 200)]]),
        posts,
        note,
      );
    },

    async linkedin(url, charge) {
      const [company] = usable(await run(PROFILE_ACTORS.linkedinCompany, { companies: [url] }, limit("apify/linkedin-company", 1)));
      if (company) await charge("apify/linkedin-company", 1);
      let posts: string[] = [];
      let note = "";
      try {
        const got = usable(await run(PROFILE_ACTORS.linkedinPosts, { targetUrls: [url], maxPosts: SOCIAL_READ_LIMITS.linkedinPosts, scrapeReactions: false, scrapeComments: false }, limit("apify/linkedin", SOCIAL_READ_LIMITS.linkedinPosts)));
        await charge("apify/linkedin", got.length);
        posts = got.map((x) => {
          const e = asItem(x.engagement);
          return post(day(asItem(x.postedAt).date ?? asItem(x.postedAt).timestamp), [["likes", num(e.likes)], ["comments", num(e.comments)], ["shares", num(e.shares)]], text(x.content, 300));
        });
      } catch (e) {
        if (!company) throw e;
        note = "Note: the recent posts could not be read this time.";
      }
      const c = company ?? {};
      return assemble(
        "linkedin",
        url,
        facts([["Company name", text(c.name, 100)], ["Tagline", text(c.tagline, 200)], ["Description", text(c.description, 800)], ["Followers", num(c.followerCount)], ["Employees on LinkedIn", num(c.employeeCount)], ["Industries", strings(c.industries)], ["Specialities", strings(c.specialities)], ["Website on page", link(c.website)]]),
        posts,
        note,
      );
    },

    async youtube(url, charge) {
      const max = SOCIAL_READ_LIMITS.youtubeVideos + SOCIAL_READ_LIMITS.youtubeShorts;
      const got = usable(await run(PROFILE_ACTORS.youtube, { startUrls: [{ url }], maxResults: SOCIAL_READ_LIMITS.youtubeVideos, maxResultsShorts: SOCIAL_READ_LIMITS.youtubeShorts, maxResultStreams: 0 }, limit("apify/youtube", max)));
      await charge("apify/youtube", got.length);
      const first = got[0] ?? {};
      const videos = got
        .filter((x) => text(x.title, 10))
        .map((x) => post(day(x.date), [["views", num(x.viewCount)], ["likes", num(x.likes)], ["comments", num(x.commentsCount)]], text(x.title, 150), text(x.duration, 12)));
      return assemble(
        "youtube",
        url,
        facts([["Channel", text(first.channelName, 100)], ["Description", text(first.channelDescription, 600)], ["Subscribers", num(first.numberOfSubscribers)], ["Videos on channel", num(first.channelTotalVideos)]]),
        videos,
      );
    },

    async twitter(url, charge) {
      const handle = xHandle(url);
      if (!handle) throw new Error("The X address has no handle we can read.");
      const got = await run(PROFILE_ACTORS.x, { searchTerms: [`from:${handle}`], sort: "Latest", maxItems: SOCIAL_READ_LIMITS.xPosts }, { maxItems: SOCIAL_READ_LIMITS.xPosts, maxChargeUsd: ceiling(SCRAPE_PRICE_USD["apify/x-profile"]) });
      await charge("apify/x-profile", 1);
      const tweets = usable(got).filter((x) => text(x.text ?? x.fullText, 10));
      if (tweets.length === 0) throw new Error(`No recent posts were found for @${handle} on X.`);
      const author = asItem(tweets[0]!.author);
      return assemble(
        "twitter",
        url,
        facts([["Name", text(author.name, 100)], ["Bio", text(author.description, 300)], ["Followers", num(author.followers)], ["Following", num(author.following)]]),
        tweets.map((x) => post(day(x.createdAt), [["likes", num(x.likeCount)], ["reposts", num(x.retweetCount)], ["replies", num(x.replyCount)], ["views", num(x.viewCount)]], text(x.text ?? x.fullText, 280), x.isReply === true ? "reply" : x.isRetweet === true ? "repost" : "")),
      );
    },
  };

  return {
    async read(platform, url, charge) {
      const safe = profileUrl(platform, url);
      if (!safe) throw new Error(`That is not a ${SOCIAL_PROFILE_LABELS[platform]} page address.`);
      return readers[platform](safe, charge);
    },
  };
}

/** Local development: clearly labelled sample evidence, so the flow can be tried without paying. */
export const fakeSocialReader: SocialReader = {
  async read(platform, url) {
    return assemble(platform, url, "Name: Sample page (test data, not real)\nFollowers: 100", ["- 2026-01-01 | 3 likes | Sample post used in local testing."]);
  },
};

/** Real reader when APIFY_TOKEN is set; the sample one (never in production) wins so local work never spends by accident. */
export function socialReaderFromEnv(env: { NODE_ENV?: string; TREND_COLLECTORS?: string; APIFY_TOKEN?: string }): SocialReader | null {
  if (env.TREND_COLLECTORS === "fake") {
    if (env.NODE_ENV === "production") throw new Error("TREND_COLLECTORS=fake is not allowed in production.");
    return fakeSocialReader;
  }
  return env.APIFY_TOKEN ? apifySocialReader(apifyClient(env.APIFY_TOKEN)) : null;
}
