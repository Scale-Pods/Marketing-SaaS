export type ChannelPlatformKey =
  | "linkedin"
  | "instagram"
  | "facebook"
  | "youtube"
  | "x";

export interface ChannelPlatformConfig {
  name: string;
  enabled: boolean;
  comingSoonLabel?: string;
  /** Skip the 7-day expiry warning for short-lived auto-refreshed or non-expiring tokens. */
  skipExpiryWarning?: boolean;
}

/**
 * Single configuration object for social OAuth providers.
 * To enable another platform once its backend provider is ready, set `enabled: true`.
 */
export const CHANNEL_PLATFORMS: Record<ChannelPlatformKey, ChannelPlatformConfig> = {
  instagram: { name: "Instagram", enabled: true, skipExpiryWarning: true },
  facebook: { name: "Facebook", enabled: true, skipExpiryWarning: true },
  linkedin: { name: "LinkedIn", enabled: true },
  youtube: { name: "YouTube", enabled: true, skipExpiryWarning: true },
  x: { name: "X (Twitter)", enabled: false, comingSoonLabel: "Coming soon" },
};

export const CHANNEL_PLATFORM_ORDER: ChannelPlatformKey[] = [
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
  "x",
];
