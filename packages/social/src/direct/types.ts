import type { AccountHealth, FoundPost, PostMetrics, ProviderAccount, ProviderComment, ProviderCredentials, PublishRequest, PublishResult, SocialPlatform } from "../types";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Where one connected account's login is kept. Implemented on the server (encrypted at rest); never in the browser. */
export interface CredentialStore {
  load(socialAccountId: string): Promise<ProviderCredentials | null>;
  /** `replace`: a fresh connection (drops any old refresh token). Otherwise a refresh: a missing refresh token keeps the old one. */
  save(socialAccountId: string, credentials: ProviderCredentials, opts: { replace: boolean }): Promise<void>;
}

/** What a platform sends back when a code (or refresh token) is swapped for a login. */
export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

/** One platform's direct API. The direct provider adds the shared parts: tokens, refresh, error handling. */
export interface PlatformAdapter {
  readonly platform: SocialPlatform;
  connectUrl(a: { state: string; redirectUri: string; codeChallenge?: string }): string;
  /** Swap the code for a login and say which account it belongs to. */
  connect(a: { code: string; redirectUri: string; codeVerifier?: string }): Promise<{ account: Omit<ProviderAccount, "credentials">; tokens: TokenSet }>;
  /** Only for platforms that issue refresh tokens. A rejected refresh token must throw `socialError("AUTH_EXPIRED")`. */
  refresh?(refreshToken: string): Promise<TokenSet>;
  publish(a: { accessToken: string; providerAccountId: string; req: PublishRequest }): Promise<PublishResult>;
  /** Cheap call that proves the login still works. Throws AUTH_EXPIRED when it does not. */
  check(a: { accessToken: string; providerAccountId: string }): Promise<AccountHealth>;
  metrics?(a: { accessToken: string; providerAccountId: string; providerPostId: string }): Promise<PostMetrics | null>;
  comments?(a: { accessToken: string; providerAccountId: string; providerPostId: string }): Promise<ProviderComment[]>;
  findPost?(a: { accessToken: string; providerAccountId: string; shortcode: string }): Promise<FoundPost | null>;
  /** A private message to the person who wrote a comment. A send whose outcome is unknown must throw UNKNOWN. */
  dm?(a: { accessToken: string; providerAccountId: string; commentId: string; message: string }): Promise<{ messageId: string }>;
  /** A public reply under a comment. Same rule as `dm`. */
  reply?(a: { accessToken: string; providerAccountId: string; commentId: string; message: string }): Promise<{ replyId: string }>;
  revoke?(a: { accessToken: string; refreshToken: string | null }): Promise<void>;
}
