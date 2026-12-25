import { SocialError, socialError } from "../errors";
import type { AccountHealth, AccountRef, CommentAnswer, FoundPost, PostMetrics, ProviderAccount, ProviderComment, PublishRequest, PublishResult, SocialPlatform, SocialProvider } from "../types";
import type { CredentialStore, PlatformAdapter } from "./types";
import type { ProviderCredentials } from "../types";

/** Refresh a little early so a token never runs out in the middle of an upload. */
const REFRESH_MARGIN_MS = 2 * 60 * 1000;

export interface DirectProviderDeps {
  adapters: PlatformAdapter[];
  credentials: CredentialStore;
  now: () => Date;
}

/**
 * Talks to each platform's own official API (no aggregator in between). Holds the shared parts:
 * finding the right login for an account, refreshing it when it is about to expire, and turning every failure
 * into a `SocialError`. The per-platform details live in the adapters.
 */
export class DirectSocialProvider implements SocialProvider {
  readonly name = "direct";
  private readonly adapters = new Map<SocialPlatform, PlatformAdapter>();
  private readonly refreshLocks = new Map<string, Promise<ProviderCredentials>>();

  constructor(private readonly deps: DirectProviderDeps) {
    for (const a of deps.adapters) this.adapters.set(a.platform, a);
  }

  /** Platforms that are set up (keys present) on this server. */
  get platforms(): SocialPlatform[] {
    return [...this.adapters.keys()];
  }

  private adapter(platform: SocialPlatform): PlatformAdapter {
    const a = this.adapters.get(platform);
    if (!a) throw socialError("PLATFORM_REJECTED", `Posting to ${platform} is not available yet.`);
    return a;
  }

  async getConnectUrl({ state, platform, redirectUri, codeChallenge }: { state: string; platform: SocialPlatform; redirectUri: string; codeChallenge?: string }): Promise<string> {
    return this.adapter(platform).connectUrl({ state, redirectUri, codeChallenge });
  }

  async accountsFromCallback({ params, platform, redirectUri, codeVerifier }: { params: Record<string, string>; brandId: string; platform: SocialPlatform; redirectUri: string; codeVerifier?: string }): Promise<ProviderAccount[]> {
    const code = params.code;
    if (!code) throw socialError("PLATFORM_REJECTED", "The platform did not send back a connection code.");
    const { account, tokens } = await this.adapter(platform).connect({ code, redirectUri, codeVerifier });
    return [{ ...account, credentials: { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, scopes: tokens.scopes } }];
  }

  /** The login for this account, refreshed first if it is about to run out. */
  private async login(ref: AccountRef, adapter: PlatformAdapter): Promise<ProviderCredentials> {
    if (!ref.socialAccountId) throw socialError("UNKNOWN");
    const stored = await this.deps.credentials.load(ref.socialAccountId);
    if (!stored) throw socialError("AUTH_EXPIRED");
    const dueAt = stored.expiresAt ? stored.expiresAt.getTime() - REFRESH_MARGIN_MS : null;
    if (dueAt === null || this.deps.now().getTime() < dueAt) return stored;
    return this.refresh(ref.socialAccountId, adapter, stored);
  }

  private async refresh(socialAccountId: string, adapter: PlatformAdapter, stored: ProviderCredentials): Promise<ProviderCredentials> {
    if (!adapter.refresh || !stored.refreshToken) throw socialError("AUTH_EXPIRED"); // no way to renew: the customer reconnects
    const inflight = this.refreshLocks.get(socialAccountId);
    if (inflight) return inflight;

    const run = (async () => {
      try {
        const fresh = await adapter.refresh!(stored.refreshToken!);
        const next: ProviderCredentials = {
          accessToken: fresh.accessToken,
          refreshToken: fresh.refreshToken ?? stored.refreshToken,
          expiresAt: fresh.expiresAt,
          scopes: fresh.scopes.length ? fresh.scopes : stored.scopes,
        };
        await this.deps.credentials.save(socialAccountId, next, { replace: false });
        return next;
      } catch (e) {
        // Another process (web vs worker) may have just rotated the refresh token.
        if (e instanceof SocialError && e.code === "AUTH_EXPIRED") {
          const latest = await this.deps.credentials.load(socialAccountId);
          if (latest && latest.refreshToken && latest.refreshToken !== stored.refreshToken) {
            return latest;
          }
        }
        throw e;
      }
    })().finally(() => {
      this.refreshLocks.delete(socialAccountId);
    });

    this.refreshLocks.set(socialAccountId, run);
    return run;
  }

  /** Run a call with a valid token. If the platform says the token is dead early, refresh once and try again. */
  private async withLogin<T>(ref: AccountRef, platform: SocialPlatform, run: (accessToken: string) => Promise<T>): Promise<T> {
    const adapter = this.adapter(platform);
    let creds = await this.login(ref, adapter);
    try {
      return await run(creds.accessToken);
    } catch (e) {
      if (!(e instanceof SocialError) || e.code !== "AUTH_EXPIRED" || !creds.refreshToken || !adapter.refresh) throw e;
      creds = await this.refresh(ref.socialAccountId!, adapter, creds);
      return run(creds.accessToken);
    }
  }

  publish(req: PublishRequest): Promise<PublishResult> {
    return this.withLogin(req, req.platform, (accessToken) => this.adapter(req.platform).publish({ accessToken, providerAccountId: req.providerAccountId, req }));
  }

  async checkAccount(providerAccountId: string, ref?: AccountRef & { platform?: SocialPlatform }): Promise<{ status: AccountHealth }> {
    if (!ref?.platform) throw socialError("UNKNOWN");
    const platform = ref.platform;
    try {
      const status = await this.withLogin(ref, platform, (accessToken) => this.adapter(platform).check({ accessToken, providerAccountId }));
      return { status };
    } catch (e) {
      if (e instanceof SocialError && e.code === "AUTH_EXPIRED") return { status: "needs_reconnect" };
      throw e;
    }
  }

  async getPostMetrics(a: AccountRef & { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<PostMetrics | null> {
    const adapter = this.adapter(a.platform);
    if (!adapter.metrics) return null;
    return this.withLogin(a, a.platform, (accessToken) => adapter.metrics!({ accessToken, providerAccountId: a.providerAccountId, providerPostId: a.providerPostId }));
  }

  async listComments(a: AccountRef & { providerAccountId: string; providerPostId: string; platform: SocialPlatform }): Promise<ProviderComment[]> {
    const adapter = this.adapter(a.platform);
    if (!adapter.comments) return [];
    return this.withLogin(a, a.platform, (accessToken) => adapter.comments!({ accessToken, providerAccountId: a.providerAccountId, providerPostId: a.providerPostId }));
  }

  async findPost(a: AccountRef & { providerAccountId: string; platform: SocialPlatform; shortcode: string }): Promise<FoundPost | null> {
    const adapter = this.adapter(a.platform);
    if (!adapter.findPost) throw socialError("PLATFORM_REJECTED", "Looking up posts is not available on this channel yet.");
    return this.withLogin(a, a.platform, (accessToken) => adapter.findPost!({ accessToken, providerAccountId: a.providerAccountId, shortcode: a.shortcode }));
  }

  async sendDm(a: CommentAnswer): Promise<{ messageId: string }> {
    const adapter = this.adapter(a.platform);
    if (!adapter.dm) throw socialError("PLATFORM_REJECTED", "Private replies are not available on this channel yet.");
    return this.withLogin(a, a.platform, (accessToken) => adapter.dm!({ accessToken, providerAccountId: a.providerAccountId, commentId: a.commentId, message: a.message }));
  }

  async replyToComment(a: CommentAnswer): Promise<{ replyId: string }> {
    const adapter = this.adapter(a.platform);
    if (!adapter.reply) throw socialError("PLATFORM_REJECTED", "Public replies are not available on this channel yet.");
    return this.withLogin(a, a.platform, (accessToken) => adapter.reply!({ accessToken, providerAccountId: a.providerAccountId, commentId: a.commentId, message: a.message }));
  }

  async revokeAccount(a: AccountRef & { providerAccountId: string; platform: SocialPlatform }): Promise<void> {
    const adapter = this.adapters.get(a.platform);
    if (!adapter?.revoke || !a.socialAccountId) return;
    const stored = await this.deps.credentials.load(a.socialAccountId);
    if (!stored) return;
    await adapter.revoke({ accessToken: stored.accessToken, refreshToken: stored.refreshToken });
  }
}
