import type { SocialProvider } from "./types.ts";
import { linkedin } from "./linkedin.ts";
import { youtube } from "./youtube.ts";

const providers: Record<string, SocialProvider> = { linkedin, youtube };

export function getProvider(platform: string): SocialProvider {
  const p = providers[platform];
  if (!p) throw new Error(`Unsupported platform: ${platform}`);
  return p;
}