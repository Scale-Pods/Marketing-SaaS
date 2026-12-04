import { createHash } from "node:crypto";
import { isSocialErrorCode, socialError } from "./errors";
import { SOCIAL_PLATFORMS, type AccountHealth, type PostMetrics, type ProviderAccount, type PublishRequest, type PublishResult, type SocialPlatform, type SocialProvider } from "./types";

/**
 * A pretend provider for tests and local development. It posts nothing anywhere.
 *
 * Failures are driven by markers in the caption, so they also work when the web app and the worker are
 * separate processes:
 *   [fail:CODE]       always fails with CODE (e.g. AUTH_EXPIRED, RATE_LIMITED, PROVIDER_DOWN, MEDIA_INVALID)
 *   [fail-once:CODE]  fails the first try for that post, then succeeds
 * Account ids starting "expired-" report needs_reconnect, "gone-" report disconnected; "down-" cannot be read.
 * Post numbers are MADE UP: steady for a given post id, so a re-sync does not jump about.
 */
export class FakeSocialProvider implements SocialProvider {
  readonly name = "fake";
  /** How many distinct posts were really "sent". A repeat of the same idempotency key does not count. */
  sentCount = 0;
  private readonly sent = new Map<string, PublishResult>();
  private readonly failedOnce = new Set<string>();

  async getConnectUrl({ state, platform, redirectUri }: { state: string; platform: SocialPlatform; redirectUri: string }): Promise<string> {
    const u = new URL(redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("fake_platform", platform);
    return u.toString();
  }

  async accountsFromCallback({ params, brandId }: { params: Record<string, string>; brandId: string }): Promise<ProviderAccount[]> {
    const platform = params.fake_platform as SocialPlatform | undefined;
    if (!platform || !SOCIAL_PLATFORMS.includes(platform)) throw new Error("The platform in the connection response is not supported.");
    // Stable per brand and platform: reconnecting updates the same account instead of adding a second one.
    const id = `fake-${platform}-${createHash("sha256").update(brandId).digest("hex").slice(0, 8)}`;
    return [{ providerAccountId: id, platform, displayName: `Fake ${platform} account`, avatarUrl: null }];
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const marker = /\[(fail|fail-once):([A-Z_]+)\]/.exec(req.caption);
    if (marker && isSocialErrorCode(marker[2]!)) {
      if (marker[1] === "fail") throw socialError(marker[2]!);
      if (!this.failedOnce.has(req.idempotencyKey)) {
        this.failedOnce.add(req.idempotencyKey);
        throw socialError(marker[2]!);
      }
    }
    const existing = this.sent.get(req.idempotencyKey);
    if (existing) return existing;
    const id = `fake_${createHash("sha256").update(req.idempotencyKey).digest("hex").slice(0, 12)}`;
    const result: PublishResult = { providerPostId: id, url: `https://example.com/fake/${id}` };
    this.sent.set(req.idempotencyKey, result);
    this.sentCount++;
    return result;
  }

  async getPostMetrics({ providerAccountId, providerPostId, platform }: { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<PostMetrics | null> {
    if (providerAccountId.startsWith("expired-")) throw socialError("AUTH_EXPIRED");
    if (providerAccountId.startsWith("down-")) throw socialError("PROVIDER_DOWN");
    const h = createHash("sha256").update(providerPostId).digest();
    const impressions = 200 + h.readUInt16BE(0) % 4800;
    const reach = Math.round(impressions * (0.55 + (h[2]! % 40) / 100));
    const likes = Math.round(reach * (0.01 + (h[3]! % 80) / 1000));
    return {
      impressions,
      reach,
      likes,
      comments: Math.round(likes * (h[4]! % 20) / 100),
      shares: Math.round(likes * (h[5]! % 12) / 100),
      saves: Math.round(likes * (h[6]! % 15) / 100),
      videoViews: platform === "youtube" || platform === "tiktok" ? Math.round(impressions * 0.7) : null,
      clicks: Math.round(reach * (h[7]! % 30) / 1000),
    };
  }

  async checkAccount(providerAccountId: string): Promise<{ status: AccountHealth }> {
    if (providerAccountId.startsWith("expired-")) return { status: "needs_reconnect" };
    if (providerAccountId.startsWith("gone-")) return { status: "disconnected" };
    return { status: "active" };
  }
}
