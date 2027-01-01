"use client";

import { SOCIAL_PROFILE_LABELS, type SocialProfilePlatform } from "@growth-os/shared";

/** The social pages found on a website, each with a tick to keep it. */
export function FoundPages({ urls, off, onToggle }: { urls: Partial<Record<SocialProfilePlatform, string>>; off: ReadonlySet<string>; onToggle: (platform: SocialProfilePlatform) => void }) {
  const list = Object.entries(urls) as [SocialProfilePlatform, string][];
  if (list.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="label mb-1.5">Your social pages we found</legend>
      {list.map(([p, url]) => (
        <label key={p} className="panel flex cursor-pointer items-center gap-3 !p-3">
          <input type="checkbox" checked={!off.has(p)} onChange={() => onToggle(p)} className="h-4 w-4 accent-primary" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-foreground">{SOCIAL_PROFILE_LABELS[p]}</span>
            <span className="block truncate text-xs text-muted-foreground">{url.replace(/^https:\/\/(www\.)?/, "")}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
