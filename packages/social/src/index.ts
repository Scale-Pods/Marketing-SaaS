import { FakeSocialProvider } from "./fake";
import { DirectSocialProvider } from "./direct/provider";
import { linkedinAdapter } from "./direct/linkedin";
import { youtubeAdapter } from "./direct/youtube";
import { DEFAULT_META_GRAPH_VERSION, facebookAdapter, instagramAdapter } from "./direct/meta";
import { xAdapter } from "./direct/x";
import type { CredentialStore, FetchLike, PlatformAdapter } from "./direct/types";
import type { SocialProvider } from "./types";

export * from "./types";
export * from "./errors";
export { FakeSocialProvider } from "./fake";
export { DirectSocialProvider } from "./direct/provider";
export { linkedinAdapter } from "./direct/linkedin";
export { youtubeAdapter } from "./direct/youtube";
export { xAdapter } from "./direct/x";
export {
  DEFAULT_META_GRAPH_VERSION,
  checkMetaTokenHealth,
  computeAppSecretProof,
  facebookAdapter,
  instagramAdapter,
  listMetaInstagramAccounts,
  listMetaPages,
  type MetaInstagramCandidate,
  type MetaPageCandidate,
} from "./direct/meta";
export type { CredentialStore, FetchLike, PlatformAdapter, TokenSet } from "./direct/types";

export interface SocialEnv {
  NODE_ENV?: string;
  SOCIAL_PROVIDER?: string;
  LINKEDIN_CLIENT_ID?: string;
  LINKEDIN_CLIENT_SECRET?: string;
  /** LinkedIn's dated API version header, YYYYMM. */
  LINKEDIN_API_VERSION?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_CONFIG_ID?: string;
  META_CONFIG_ID_INSTAGRAM?: string;
  META_GRAPH_VERSION?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
}

export interface SocialDeps {
  /** Required for SOCIAL_PROVIDER=direct: where each connected account's login is kept. */
  credentials?: CredentialStore;
  fetch?: FetchLike;
  now?: () => Date;
}

const DEFAULT_LINKEDIN_VERSION = "202611";

/** The platforms whose official-API keys are present in this environment. */
export function directAdapters(env: SocialEnv, deps: SocialDeps = {}): PlatformAdapter[] {
  const fetchFn: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? (() => new Date());
  const out: PlatformAdapter[] = [];
  if (env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET) {
    out.push(linkedinAdapter({ clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET, apiVersion: env.LINKEDIN_API_VERSION || DEFAULT_LINKEDIN_VERSION, fetch: fetchFn, now }));
  }
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    out.push(youtubeAdapter({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, fetch: fetchFn, now }));
  }
  const metaVersion = env.META_GRAPH_VERSION?.trim() || DEFAULT_META_GRAPH_VERSION;
  if (env.META_APP_ID && env.META_APP_SECRET && env.META_CONFIG_ID) {
    out.push(facebookAdapter({ appId: env.META_APP_ID, appSecret: env.META_APP_SECRET, configId: env.META_CONFIG_ID, graphVersion: metaVersion, fetch: fetchFn }));
  }
  if (env.META_APP_ID && env.META_APP_SECRET && env.META_CONFIG_ID_INSTAGRAM) {
    out.push(instagramAdapter({ appId: env.META_APP_ID, appSecret: env.META_APP_SECRET, configId: env.META_CONFIG_ID_INSTAGRAM, graphVersion: metaVersion, fetch: fetchFn }));
  }
  if (env.X_CLIENT_ID && env.X_CLIENT_SECRET) {
    out.push(xAdapter({ clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, fetch: fetchFn }));
  }
  return out;
}

/**
 * Pick the provider from the environment. In production a provider must be chosen on purpose:
 * we never silently publish to a fake.
 *   fake    pretend provider (tests, local development)
 *   direct  each platform's own official API, with our own app keys (LinkedIn, YouTube; Meta and X are added next)
 */
export function getSocialProvider(env: SocialEnv, deps: SocialDeps = {}): SocialProvider {
  const name = env.SOCIAL_PROVIDER;
  if (!name && env.NODE_ENV === "production") {
    throw new Error("SOCIAL_PROVIDER must be set in production (the fake provider is never used by default there).");
  }
  if (!name || name === "fake") return new FakeSocialProvider();
  if (name === "direct") {
    if (!deps.credentials) throw new Error('SOCIAL_PROVIDER "direct" needs a credential store.');
    return new DirectSocialProvider({ adapters: directAdapters(env, deps), credentials: deps.credentials, now: deps.now ?? (() => new Date()) });
  }
  throw new Error(`Social provider "${name}" is not available yet.`);
}
