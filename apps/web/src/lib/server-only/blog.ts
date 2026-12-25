import "server-only";
import { EMPTY_CTA, blogBodySchema, blogCtaSchema, blogFaqsSchema, type BlogBrand, type BlogContent } from "@growth-os/shared";
import type { BlogPost } from "@growth-os/db";
import type { createClient } from "@/lib/supabase/server";
import { signMediaPaths } from "@/lib/server-only/media-urls";

type Client = Awaited<ReturnType<typeof createClient>>;

/** A stored post as the editor and the page templates read it. */
export function toBlogContent(row: BlogPost): BlogContent {
  const body = blogBodySchema.safeParse(row.body);
  // Showing an empty editor here would invite someone to save over the real text.
  if (!body.success) throw new Error("This blog post could not be read.");
  const faqs = blogFaqsSchema.safeParse(row.faqs);
  const cta = blogCtaSchema.safeParse(row.cta);
  return {
    title: row.title,
    category: row.category,
    author: row.author_name,
    excerpt: row.excerpt,
    metaTitle: row.meta_title,
    metaDescription: row.meta_description,
    coverAssetId: row.cover_asset_id,
    coverAlt: row.cover_alt,
    body: body.data,
    faqs: faqs.success ? faqs.data : [],
    cta: cta.success ? cta.data : EMPTY_CTA,
    template: row.template,
    theme: row.theme,
  };
}

/** The colours and fonts a post is drawn in. */
export async function loadBlogBrand(supabase: Client, orgId: string, brand: { id: string; name: string }): Promise<BlogBrand> {
  const { data } = await supabase.from("brand_kits").select("colors, fonts").eq("org_id", orgId).eq("brand_id", brand.id).maybeSingle();
  return { name: brand.name, colors: data?.colors ?? {}, fonts: data?.fonts ?? {} };
}

/** Short-lived links for pictures of this workspace, by upload id. `orgId` comes from the session. */
export async function blogImageUrls(supabase: Client, orgId: string, assetIds: (string | null)[]): Promise<Record<string, string>> {
  const ids = [...new Set(assetIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return {};
  const { data } = await supabase.from("media_assets").select("id, path").eq("org_id", orgId).in("id", ids);
  const urls = await signMediaPaths(orgId, (data ?? []).map((a) => a.path));
  return Object.fromEntries((data ?? []).flatMap((a) => (urls[a.path] ? [[a.id, urls[a.path]!]] : [])));
}

export const blogAssetIds = (c: BlogContent) => [c.coverAssetId, ...c.body.map((b) => (b.type === "image" ? b.assetId : null))];
