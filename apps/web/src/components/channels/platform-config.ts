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
}

/**
 * Single configuration object for social OAuth providers.
 * To enable another platform once its backend provider is ready, set `enabled: true`.
 */
export const CHANNEL_PLATFORMS: Record<ChannelPlatformKey, ChannelPlatformConfig> = {
  instagram: { name: "Instagram", enabled: false, comingSoonLabel: "Coming soon" },
  facebook: { name: "Facebook", enabled: false, comingSoonLabel: "Coming soon" },
  linkedin: { name: "LinkedIn", enabled: true },
  youtube: { name: "YouTube", enabled: false, comingSoonLabel: "Coming soon" },
  x: { name: "X (Twitter)", enabled: false, comingSoonLabel: "Coming soon" },
};

export const CHANNEL_PLATFORM_ORDER: ChannelPlatformKey[] = [
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
  "x",
];
