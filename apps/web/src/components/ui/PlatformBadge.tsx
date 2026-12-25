import React from "react";
import { clsx } from "clsx";

export type SocialPlatform = "instagram" | "facebook" | "linkedin" | "youtube" | "x";

interface PlatformBadgeProps {
  /** Missing for content that was not written for one platform: no badge is shown. */
  platform: SocialPlatform | string | null | undefined;
  size?: "sm" | "md";
  /** Just the glyph in a small round mark, for tight places such as a calendar cell. */
  iconOnly?: boolean;
  className?: string;
}

const IG_GRADIENT =
  "linear-gradient(45deg,#feda75 0%,#fa7e1e 25%,#d62976 50%,#962fbf 75%,#4f5bd5 100%)";

function IgGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="2" y="2" width="20" height="20" rx="6" stroke="#fff" strokeWidth="2" />
      <circle cx="12" cy="12" r="4.4" stroke="#fff" strokeWidth="2" />
      <circle cx="17.6" cy="6.4" r="1.4" fill="#fff" />
    </svg>
  );
}
function FbGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="#fff" aria-hidden>
      <path d="M13.5 21v-7.9h2.7l.4-3.1h-3.1V8c0-.9.25-1.5 1.55-1.5H17V3.7c-.3 0-1.3-.12-2.45-.12-2.42 0-4.05 1.48-4.05 4.2v2.32H8v3.1h2.5V21z" />
    </svg>
  );
}
function LiGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="#fff" aria-hidden>
      <path d="M6.94 5a1.94 1.94 0 11-3.88 0 1.94 1.94 0 013.88 0zM3.4 8.4h3.1V21H3.4zM9.1 8.4h2.97v1.72h.04c.41-.78 1.42-1.6 2.93-1.6 3.13 0 3.71 2.06 3.71 4.74V21h-3.1v-5.4c0-1.29-.02-2.95-1.8-2.95-1.8 0-2.07 1.4-2.07 2.85V21H9.1z" />
    </svg>
  );
}
function YtGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="#fff" aria-hidden>
      <path d="M21.6 7.2s-.2-1.4-.8-2c-.75-.8-1.6-.8-2-.85C16 4.2 12 4.2 12 4.2h0s-4 0-6.8.15c-.4.05-1.25.05-2 .85-.6.6-.8 2-.8 2S2.2 8.8 2.2 10.5v1.6c0 1.7.2 3.3.2 3.3s.2 1.4.8 2c.75.8 1.75.75 2.2.85 1.6.15 6.6.15 6.6.15s4 0 6.8-.15c.4-.05 1.25-.05 2-.85.6-.6.8-2 .8-2s.2-1.6.2-3.3v-1.6c0-1.7-.2-3.3-.2-3.3zM9.9 14.4V8.9l5.15 2.75z" />
    </svg>
  );
}
function XGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="#fff" aria-hidden>
      <path d="M18.9 2.4h3.3l-7.2 8.2 8.5 11.1h-6.6l-5.2-6.8-5.9 6.8H2.4l7.7-8.8L1.9 2.4h6.8l4.7 6.2zM17.7 19.7h1.8L7.5 4.3H5.5z" />
    </svg>
  );
}

const PLATFORMS: Record<string, { bg: string; label: string; glyph: React.ReactNode }> = {
  instagram: { bg: IG_GRADIENT, label: "Instagram", glyph: <IgGlyph /> },
  facebook: { bg: "#1877F2", label: "Facebook", glyph: <FbGlyph /> },
  linkedin: { bg: "#0A66C2", label: "LinkedIn", glyph: <LiGlyph /> },
  youtube: { bg: "#FF0000", label: "YouTube", glyph: <YtGlyph /> },
  x: { bg: "#000000", label: "X", glyph: <XGlyph /> },
};

/** Accounts store names like "linkedin_page", so match on the start of the name, not the whole value. */
function lookup(platform: string) {
  const p = platform.toLowerCase();
  const key = p === "ig" ? "instagram" : p === "fb" ? "facebook" : p === "twitter" ? "x" : Object.keys(PLATFORMS).find((k) => p.startsWith(k));
  return key ? { key, meta: PLATFORMS[key] } : null;
}

/** Solid brand-colour pill with the platform's glyph. An unknown platform gets a neutral pill with its own name. */
export function PlatformBadge({ platform, size = "sm", iconOnly = false, className }: PlatformBadgeProps) {
  if (!platform) return null;
  const found = lookup(platform);
  const known = found?.meta;
  const meta = known ?? { bg: "var(--fill-tertiary)", label: platform, glyph: null };

  return (
    <span
      title={iconOnly ? meta.label : undefined}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full font-semibold leading-none whitespace-nowrap",
        iconOnly ? "h-[18px] w-[18px] justify-center text-[10px]" : size === "sm" ? "px-2 py-[3px] text-[10.5px]" : "px-2.5 py-1 text-[11.5px]",
        known ? "text-white" : "text-secondary",
        className
      )}
      style={{
        background: meta.bg,
        // X is black: a hairline keeps it visible on the dark theme.
        boxShadow: found?.key === "x" ? "inset 0 0 0 1px rgba(255,255,255,0.22)" : undefined,
      }}
    >
      {meta.glyph}
      {iconOnly ? <span className={meta.glyph ? "sr-only" : undefined}>{meta.glyph ? meta.label : meta.label.charAt(0).toUpperCase()}</span> : meta.label}
    </span>
  );
}
