import "server-only";
import { AppError } from "@growth-os/shared";
import { getSocialProvider, DirectSocialProvider, SOCIAL_PLATFORMS, type SocialPlatform, type SocialProvider } from "@growth-os/social";
import { supabaseCredentialStore } from "@growth-os/db";
import { createAdminClient } from "./supabase-admin";

let provider: SocialProvider | null = null;

/** The configured social provider. In production SOCIAL_PROVIDER must be set on purpose (never defaults to the fake). */
export function socialProvider(): SocialProvider {
  try {
    return socialProviderUnchecked();
  } catch (e) {
    if (e instanceof AppError) throw e;
    // A setup problem (for example SOCIAL_PROVIDER missing). The wording is ours and holds no secret: show it, not "something went wrong".
    throw new AppError("INTERNAL_ERROR", `Channel connections are not set up on this server. ${e instanceof Error ? e.message : ""}`.trim(), 500);
  }
}

function socialProviderUnchecked(): SocialProvider {
  provider ??= getSocialProvider(
    {
      NODE_ENV: process.env.NODE_ENV,
      SOCIAL_PROVIDER: process.env.SOCIAL_PROVIDER,
      LINKEDIN_CLIENT_ID: process.env.LINKEDIN_CLIENT_ID,
      LINKEDIN_CLIENT_SECRET: process.env.LINKEDIN_CLIENT_SECRET,
      LINKEDIN_API_VERSION: process.env.LINKEDIN_API_VERSION,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      META_APP_ID: process.env.META_APP_ID,
      META_APP_SECRET: process.env.META_APP_SECRET,
      META_CONFIG_ID: process.env.META_CONFIG_ID,
      META_CONFIG_ID_INSTAGRAM: process.env.META_CONFIG_ID_INSTAGRAM,
      META_GRAPH_VERSION: process.env.META_GRAPH_VERSION,
      X_CLIENT_ID: process.env.X_CLIENT_ID,
      X_CLIENT_SECRET: process.env.X_CLIENT_SECRET,
    },
    { credentials: supabaseCredentialStore(createAdminClient()) },
  );
  return provider;
}

/** Platforms a customer can connect right now: with direct publishing, only those whose app keys are set up. */
export function connectablePlatforms(): SocialPlatform[] {
  const p = socialProvider();
  return p instanceof DirectSocialProvider ? p.platforms : [...SOCIAL_PLATFORMS];
}
