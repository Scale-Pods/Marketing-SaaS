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
  /** Made by AI. */
  ai?: boolean;
}

/** Which of our own account rows a call is for. Needed by providers that hold the login token themselves. */
export interface AccountRef {
  /** `social_accounts.id`: the one row this call belongs to (tokens are kept per row, never looked up by name). */
  socialAccountId?: string;
}

export interface PublishRequest extends AccountRef {
  /** Our post id. A provider must treat a repeat of the same key as the same post (never post twice). */
  idempotencyKey: string;
  /** The provider's id for the connected account. */
  providerAccountId: string;
  platform: SocialPlatform;
  caption: string;
  media: MediaItem[];
  options: Record<string, unknown>;
  /**
   * The post shows something made by AI. Instagram stops recommending realistic AI pictures that do not say so, and
   * YouTube asks for it. Facebook, X and LinkedIn have no field for it.
   */
  madeWithAi?: boolean;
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

/** A post on the connected account, found by the link someone pasted. */
export interface FoundPost {
  providerPostId: string;
  caption: string;
}

/** A private message or public reply that answers a comment. */
export interface CommentAnswer extends AccountRef {
  /** A provider must treat a repeat of the same key as the same message (never send twice). */
  idempotencyKey: string;
  providerAccountId: string;
  platform: SocialPlatform;
  commentId: string;
  message: string;
}

/**
 * The login a provider holds for one connected account. Only providers that talk to the platform directly return
 * it; the server stores it encrypted (never in a table column a customer can read) and hands it back to the
 * same provider when it posts. Aggregator providers never return one.
 */
export interface ProviderCredentials {
  accessToken: string;
  refreshToken: string | null;
  /** When the access token stops working. null = the platform did not say. */
  expiresAt: Date | null;
  scopes: string[];
}

export interface ProviderAccount {
  providerAccountId: string;
  platform: SocialPlatform;
  displayName: string;
  avatarUrl: string | null;
  credentials?: ProviderCredentials;
}

/**
 * The one door to every social provider. Adapters (bundle.social, Zernio, direct APIs) implement this and
 * nothing else in the app talks to a provider. All failures are thrown as `SocialError`.
 */
export interface SocialProvider {
  readonly name: string;
  /** URL the customer is sent to, to connect an account. `state` must come back unchanged. */
  getConnectUrl(args: { state: string; platform: SocialPlatform; redirectUri: string; codeChallenge?: string }): Promise<string>;
  /**
   * After the provider redirects back: which accounts did the customer connect?
   * `platform` is the one chosen when the connection started (taken from our stored state, never from the URL).
   */
  accountsFromCallback(args: { params: Record<string, string>; brandId: string; platform: SocialPlatform; redirectUri: string; codeVerifier?: string }): Promise<ProviderAccount[]>;
  publish(req: PublishRequest): Promise<PublishResult>;
  /** Is the connection still valid? Used by the daily health check. */
  checkAccount(providerAccountId: string, ref?: AccountRef & { platform?: SocialPlatform }): Promise<{ status: AccountHealth }>;
  /** Current numbers for a post we sent. null when the platform no longer has it. */
  getPostMetrics(args: AccountRef & { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<PostMetrics | null>;
  /** The comments on a post. */
  listComments(args: AccountRef & { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<ProviderComment[]>;
  /** A post already on the account, by the short code in its address. null when the account has no such post. */
  findPost(args: AccountRef & { providerAccountId: string; platform: SocialPlatform; shortcode: string }): Promise<FoundPost | null>;
  /** A private reply to the person who commented. Platforms allow this for 7 days after the comment. */
  sendDm(args: CommentAnswer): Promise<{ messageId: string }>;
  /** A public reply under the comment. */
  replyToComment(args: CommentAnswer): Promise<{ replyId: string }>;
  /** Tell the platform we no longer hold access (best effort; the caller removes our own copy either way). */
  revokeAccount?(args: AccountRef & { providerAccountId: string; platform: SocialPlatform }): Promise<void>;
}
