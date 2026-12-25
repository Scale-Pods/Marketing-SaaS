/**
 * The link a person copies from Instagram for a post or reel. Only the short code identifies the post; anything else in
 * the address (who shared it, tracking) is dropped.
 */
export function instagramPostLink(input: string): { shortcode: string; url: string } | null {
  let link: URL;
  try {
    link = new URL(input.trim());
  } catch {
    return null;
  }
  if (link.protocol !== "https:" || !["instagram.com", "www.instagram.com"].includes(link.hostname)) return null;
  // /p/CODE, /reel/CODE, /reels/CODE, /tv/CODE, each optionally after a username
  const found = link.pathname.match(/^(?:\/[A-Za-z0-9._]+)?\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})\/?$/);
  if (!found) return null;
  return { shortcode: found[1]!, url: `https://www.instagram.com/p/${found[1]!}/` };
}
