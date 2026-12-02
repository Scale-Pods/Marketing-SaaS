import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { ReviewView } from "@/components/review/ReviewView";
import type { ReviewContentItem } from "@/components/review/ReviewPreviewModal";
import type { ContentItem, ContentItemMedia } from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const { data: itemsData } = await supabase
    .from("content_items")
    .select("*")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false })
    .limit(100);

  const rawItems = (itemsData ?? []) as ContentItem[];
  const itemIds = rawItems.map((i) => i.id);
  const mediaByItem = new Map<string, ContentItemMedia[]>();
  const pathsToSign: (string | null | undefined)[] = [];

  if (itemIds.length > 0) {
    const { data: mediaData } = await supabase
      .from("content_item_media")
      .select("*")
      .eq("org_id", org.id)
      .in("content_item_id", itemIds)
      .order("position", { ascending: true });

    for (const m of (mediaData ?? []) as ContentItemMedia[]) {
      const list = mediaByItem.get(m.content_item_id) ?? [];
      list.push(m);
      mediaByItem.set(m.content_item_id, list);
      pathsToSign.push(m.path, m.thumb_path);
    }
  }

  const items: ReviewContentItem[] = rawItems.map((item) => ({
    ...item,
    media: mediaByItem.get(item.id) ?? [],
  }));

  const signedUrls = await signMediaPaths(org.id, pathsToSign);

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Creative"
        serifWord="review"
        subtitle="Preview mockups, swipe carousels, leave reviewer notes, and approve posts before publishing."
      />
      <ReviewView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        items={items}
        signedUrls={signedUrls}
      />
    </AppShell>
  );
}
