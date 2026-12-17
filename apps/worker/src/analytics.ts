import { ANALYTICS_SYNC_DAYS, ANALYTICS_SYNC_MAX_POSTS, engagementOf, engagementRate } from "@growth-os/shared";
import { SocialError, type SocialPlatform, type SocialProvider } from "@growth-os/social";
import type { Logger } from "./runner";

export interface AnalyticsAccount {
  id: string;
  org_id: string;
  brand_id: string;
  provider: string;
  provider_account_id: string;
  platform: string;
  status: string;
}

export interface AnalyticsPost {
  id: string;
  provider_post_id: string;
  published_at: string;
}

/** One row of `post_analytics`. */
export interface MetricsRow {
  org_id: string;
  brand_id: string;
  social_account_id: string;
  scheduled_post_id: string;
  provider_post_id: string;
  platform: string;
  published_at: string;
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  video_views: number | null;
  clicks: number | null;
  engagement: number;
  engagement_rate: number | null;
  fetched_at: string;
}

export interface AnalyticsStore {
  loadAccount(accountId: string): Promise<{ account: AnalyticsAccount; syncRunning: boolean; orgActive: boolean } | null>;
  /** Published posts of this channel, newest first. */
  publishedPosts(account: AnalyticsAccount, since: Date, limit: number): Promise<AnalyticsPost[]>;
  /** Insert or update on (org_id, provider_post_id). */
  saveMetrics(rows: MetricsRow[]): Promise<void>;
  flagReconnect(accountId: string): Promise<void>;
  /** Close the running sync. A failure carries the reason a customer can read. */
  finish(accountId: string, ok: boolean, posts: number, error: string | null): Promise<void>;
}

/** Failures that would repeat for every other post of the channel. */
const STOP_ON = new Set(["AUTH_EXPIRED", "RATE_LIMITED", "PROVIDER_DOWN"]);

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Read the current numbers for one channel's published posts. The database claimed the sync before this runs
 * (`claim_due_analytics`), and every path ends in `finish`: numbers already read are kept, and anything that
 * went wrong is recorded as a failed sync with its reason.
 */
export async function syncAccountAnalytics(d: { store: AnalyticsStore; provider: SocialProvider; now: () => Date; log: Logger }, accountId: string): Promise<void> {
  const found = await d.store.loadAccount(accountId);
  if (!found || !found.syncRunning) return;
  const { account, orgActive } = found;
  const ids = { account_id: account.id, org_id: account.org_id };

  const refuse = !orgActive
    ? "This workspace is not active."
    : account.status !== "active"
      ? "Reconnect this channel to update its numbers."
      : account.provider !== d.provider.name
        ? "This channel was connected through a different publishing service. Reconnect it."
        : null;
  if (refuse) return d.store.finish(account.id, false, 0, refuse);

  const rows: MetricsRow[] = [];
  let unreadable = 0;
  let stopped: string | null = null;
  try {
    const now = d.now();
    const since = new Date(now.getTime() - ANALYTICS_SYNC_DAYS * 86_400_000);
    const posts = await d.store.publishedPosts(account, since, ANALYTICS_SYNC_MAX_POSTS);
    for (const post of posts) {
      try {
        const m = await d.provider.getPostMetrics({ socialAccountId: account.id, providerAccountId: account.provider_account_id, providerPostId: post.provider_post_id, platform: account.platform as SocialPlatform });
        if (!m) continue; // no longer on the platform: the last numbers stay
        const engagement = engagementOf(m);
        rows.push({
          org_id: account.org_id,
          brand_id: account.brand_id,
          social_account_id: account.id,
          scheduled_post_id: post.id,
          provider_post_id: post.provider_post_id,
          platform: account.platform,
          published_at: post.published_at,
          impressions: m.impressions,
          reach: m.reach,
          likes: m.likes,
          comments: m.comments,
          shares: m.shares,
          saves: m.saves,
          video_views: m.videoViews,
          clicks: m.clicks,
          engagement,
          engagement_rate: engagementRate(engagement, m.reach, m.impressions),
          fetched_at: now.toISOString(),
        });
      } catch (e) {
        d.log.error("could not read a post's numbers", { ...ids, post_id: post.id, error: text(e) });
        if (e instanceof SocialError && STOP_ON.has(e.code)) {
          if (e.code === "AUTH_EXPIRED") await d.store.flagReconnect(account.id);
          stopped = e.message;
          break;
        }
        unreadable++;
      }
    }
    if (rows.length > 0) await d.store.saveMetrics(rows);
    const problem = stopped ?? (unreadable > 0 ? `${unreadable} of ${posts.length} posts could not be read. It will be tried again.` : null);
    await d.store.finish(account.id, problem === null, rows.length, problem);
  } catch (e) {
    d.log.error("analytics sync failed", { ...ids, error: text(e) });
    await d.store.finish(account.id, false, 0, "The numbers could not be saved. It will be tried again.");
  }
}
