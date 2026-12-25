import { createHash, randomBytes } from "node:crypto";
import type { BlogContent } from "./blog";
import type { BlogBrand } from "./blog-render";
import { blogPostData, type BlogPostData } from "./blog-export";
import { KIT_FILES, LIVE_GUIDE } from "./blog-kits";
import type { LiveKit } from "./blog-publish";

/**
 * A website the customer built reads its approved posts from us. Server code only.
 * Import as "@growth-os/shared/src/blog-live".
 */

const KEY = /^gblog_[A-Za-z0-9_-]{43}$/;
const fingerprint = (key: string) => createHash("sha256").update(key).digest("hex");

/** A new key, shown once, and the fingerprint we keep instead of it. */
export function newLiveKey(): { key: string; hash: string } {
  const key = `gblog_${randomBytes(32).toString("base64url")}`;
  return { key, hash: fingerprint(key) };
}

/** Null when this cannot be one of our keys. */
export const liveKeyHash = (key: string): string | null => (KEY.test(key) ? fingerprint(key) : null);

/** Where the website's own files show a post. */
export function livePostUrl(blogUrl: string, kit: LiveKit, slug: string): string {
  const base = blogUrl.replace(/\/+$/, "");
  // The PHP blog understands this form with and without "pretty" addresses.
  return kit === "php" ? `${base}/?post=${slug}` : `${base}/${slug}`;
}

/** The copy of one approved post that the website gets, and the pictures it may fetch. */
export function buildLivePost(i: {
  content: BlogContent;
  slug: string;
  date: string;
  brand: BlogBrand;
  /** File type of each picture that exists, by upload id. */
  imageTypes: Record<string, string>;
  pictureUrl: (assetId: string) => string;
}): { data: BlogPostData; pictures: Record<string, true> } {
  const pictures: Record<string, true> = {};
  const data = blogPostData(i.content, i.slug, i.date, i.brand, (id) => {
    if (!i.imageTypes[id]) return null;
    pictures[id] = true;
    return i.pictureUrl(id);
  });
  return { data, pictures };
}

/** The files a website needs to read its posts by itself. The key is not in them: the customer puts it in. */
export function buildLiveKit(kit: LiveKit, apiUrl: string): Record<string, string> {
  const files = Object.entries(KIT_FILES[kit])
    // Without a server there is nowhere to keep the key.
    .filter(([path]) => !path.startsWith("react/"))
    .map(([path, text]) => [path, text.split("@@API@@").join(apiUrl)] as const);
  return { "README.txt": LIVE_GUIDE[kit], ...Object.fromEntries(files) };
}
