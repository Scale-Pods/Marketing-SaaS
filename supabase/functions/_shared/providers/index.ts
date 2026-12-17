import type { SocialProvider } from "./types.ts";
import { linkedin } from "./linkedin.ts";
import { youtube } from "./youtube.ts";
import { facebook, instagram } from "./facebook.ts";

const providers: Record<string, SocialProvider> = { linkedin, youtube, facebook, instagram };

export function getProvider(platform: string): SocialProvider {
  const p = providers[platform];
  if (!p) throw new Error(`Unsupported platform: ${platform}`);
  return p;
}