export type SocialPlatform = "instagram" | "facebook" | "linkedin" | "linkedin_page" | "youtube" | "x" | "tiktok" | "threads" | "pinterest";

export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = [
  "instagram",
  "facebook",
  "linkedin",
  "linkedin_page",
  "youtube",
  "x",
  "tiktok",
  "threads",
  "pinterest",
];

export type AccountHealth = "active" | "needs_reconnect" | "disconnected";

export interface MediaItem {
  /** A short-lived URL the provider can fetch. */
  url: string;
  type: "image" | "video" | "pdf";
}

export interface PublishRequest {
  /** Our post id. A provider must treat a repeat of the same key as the same post (never post twice). */
  idempotencyKey: string;
  /** The provider's id for the connected account (we never hold the login token). */
  providerAccountId: string;
  platform: SocialPlatform;
  caption: string;
  media: MediaItem[];
  options: Record<string, unknown>;
}

export interface PublishResult {
  providerPostId: string;
  /** Link to the live post, when the provider returns one. */
  url: string | null;
}

/** What a platform reports about one post. null = it does not report that number. */
export interface PostMetrics {
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  videoViews: number | null;
  clicks: number | null;
}

/** One comment on a post we know. */
export interface ProviderComment {
  commentId: string;
  commenterId: string;
  username: string;
  text: string;
  commentedAt: string;
  /** Written by the connected account itself. */
  fromSelf: boolean;
}

/** A private message or public reply that answers a comment. */
export interface CommentAnswer {
  /** A provider must treat a repeat of the same key as the same message (never send twice). */
  idempotencyKey: string;
  providerAccountId: string;
  platform: SocialPlatform;
  commentId: string;
  message: string;
}

export interface ProviderAccount {
  providerAccountId: string;
  platform: SocialPlatform;
  displayName: string;
  avatarUrl: string | null;
}

/**
 * The one door to every social provider. Adapters (bundle.social, Zernio, direct APIs) implement this and
 * nothing else in the app talks to a provider. All failures are thrown as `SocialError`.
 */
export interface SocialProvider {
  readonly name: string;
  /** URL the customer is sent to, to connect an account. `state` must come back unchanged. */
  getConnectUrl(args: { state: string; platform: SocialPlatform; redirectUri: string }): Promise<string>;
  /** After the provider redirects back: which accounts did the customer connect? */
  accountsFromCallback(args: { params: Record<string, string>; brandId: string }): Promise<ProviderAccount[]>;
  publish(req: PublishRequest): Promise<PublishResult>;
  /** Is the connection still valid? Used by the daily health check. */
  checkAccount(providerAccountId: string): Promise<{ status: AccountHealth }>;
  /** Current numbers for a post we sent. null when the platform no longer has it. */
  getPostMetrics(args: { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<PostMetrics | null>;
  /** The comments on a post. */
  listComments(args: { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<ProviderComment[]>;
  /** A private reply to the person who commented. Platforms allow this for 7 days after the comment. */
  sendDm(args: CommentAnswer): Promise<{ messageId: string }>;
  /** A public reply under the comment. */
  replyToComment(args: CommentAnswer): Promise<{ replyId: string }>;
}
