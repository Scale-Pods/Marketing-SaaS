import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { DEFAULT_IMAGE_MODEL, imageModels } from "@growth-os/ai";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { ContentView } from "@/components/content/ContentView";
import type { ContentLibraryItem } from "@/components/content/ContentLibrary";
import type {
  ContentItem,
  ContentItemMedia,
  StudioJob,
} from "@growth-os/db";

export const dynamic = "force-dynamic";

export default async function ContentPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand, brands } = ctx;

  const [itemsRes, strategiesRes, batchJobsRes, accessRes] = await Promise.all([
    supabase
      .from("content_items")
      .select("*")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("strategies")
      .select("brand_id")
      .eq("org_id", org.id)
      .eq("status", "approved"),
    supabase
      .from("studio_jobs")
      .select("*")
      .eq("org_id", org.id)
      .not("batch_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.rpc("my_review_access", { p_org: org.id }),
  ]);

  const rawItems = (itemsRes.data ?? []) as ContentItem[];
  const approvedBrandIds = Array.from(
    new Set((strategiesRes.data ?? []).map((s) => s.brand_id)),
  );
  const batchJobs = (batchJobsRes.data ?? []) as StudioJob[];

  const itemIds = rawItems.map((i) => i.id);
  const mediaByItem = new Map<string, ContentItemMedia[]>();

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
    }
  }

  const pathsToSign: (string | null | undefined)[] = [];
  const items: ContentLibraryItem[] = rawItems.map((item) => {
    const media = mediaByItem.get(item.id) ?? [];
    const first = media.find((m) => m.position === 0) ?? media[0] ?? null;
    const firstPath = first ? first.thumb_path ?? first.path : null;
    if (firstPath) pathsToSign.push(firstPath);
    return {
      ...item,
      firstMediaPath: firstPath,
      mediaCount: media.length,
    };
  });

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
        title="Content"
        serifWord="library"
        subtitle="Browse your saved posts and generate a full week of content from your approved strategy."
      />
      <ContentView
        brands={brands}
        defaultBrandId={brand?.id ?? brands[0]?.id ?? null}
        items={items}
        approvedBrandIds={approvedBrandIds}
        batchJobs={batchJobs}
        signedUrls={signedUrls}
        approvalRequired={accessRes.data?.[0]?.maker_checker ?? false}
        models={imageModels()}
        defaultModel={DEFAULT_IMAGE_MODEL}
      />
    </AppShell>
  );
}
