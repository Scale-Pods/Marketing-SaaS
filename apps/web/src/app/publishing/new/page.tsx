import Link from "next/link";
import { createLogger } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { signMediaPaths } from "@/lib/server-only/media-urls";
import { blockedReason } from "@/lib/publish-rules";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { PostComposer, type ComposerItem } from "@/components/composer/PostComposer";
import type { SocialConnectionRow } from "@/components/channels/ChannelsClient";
import type { ContentItemMedia, SocialAccount } from "@growth-os/db";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const log = createLogger({ service: "web", route: "publishing-new" });

export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ item?: string | string[] }> }) {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  const { item: itemParam } = await searchParams;
  const itemId = typeof itemParam === "string" && UUID.test(itemParam) ? itemParam : null;

  // What this person may do, decided by the database.
  const [accessRes, selfRes] = await Promise.all([supabase.rpc("my_review_access", { p_org: org.id }), supabase.rpc("can_self_approve", { p_org: org.id })]);
  const approvalRequired = accessRes.data?.[0]?.maker_checker ?? false;
  const reviewLevel = accessRes.data?.[0]?.level ?? 0;

  let item: ComposerItem | null = null;
  let brandId = brand?.id ?? "";
  let brandName = brand?.name ?? org.name;
  let missing = false;

  if (itemParam !== undefined) {
    const { data: row } = itemId
      ? await supabase.from("content_items").select("*, post_caption").eq("org_id", org.id).eq("id", itemId).maybeSingle()
      : { data: null };
    if (!row) {
      missing = true;
    } else {
      const { data: mediaData } = await supabase
        .from("content_item_media")
        .select("*")
        .eq("org_id", org.id)
        .eq("content_item_id", row.id)
        .order("position", { ascending: true });
      const files = (mediaData ?? []) as ContentItemMedia[];
      const urls = await signMediaPaths(org.id, files.map((m) => m.path));
      item = {
        id: row.id,
        title: row.title,
        caption: row.post_caption ?? "",
        blockedReason: blockedReason(row.status, row.approved_at, approvalRequired),
        media: files.map((m) => ({ kind: m.kind === "pdf" ? "pdf" : m.kind === "video" ? "video" : "image", url: urls[m.path] ?? null })),
      };
      brandId = row.brand_id;
      brandName = ctx.brands.find((b) => b.id === row.brand_id)?.name ?? org.name;
    }
  }

  let accounts: SocialAccount[] = [];
  let connections: SocialConnectionRow[] = [];
  const connectionColumns =
    "id, brand_id, platform, account_id, account_name, status, expires_at, scopes, created_at";
  if (brandId) {
    const [accountsRes, connectionsRes] = await Promise.all([
      supabase
        .from("social_accounts")
        .select("*")
        .eq("org_id", org.id)
        .eq("brand_id", brandId)
        .order("created_at", { ascending: true }),
      supabase
        .from("social_connections" as never)
        .select(connectionColumns)
        .eq("brand_id", brandId)
        .neq("status", "disconnected")
        .order("created_at", { ascending: true }),
    ]);
    if (connectionsRes.error) {
      log.error("social_connections query failed", {
        code: connectionsRes.error.code,
        message: connectionsRes.error.message,
        brandId,
        orgId: org.id,
        selectedColumns: connectionColumns.split(", "),
        usesSelectStar: false,
      });
    }
    accounts = (accountsRes.data ?? []) as SocialAccount[];
    connections = (connectionsRes.data ?? []) as unknown as SocialConnectionRow[];
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Compose &"
        serifWord="schedule"
        subtitle={item ? `Publish “${item.title ?? "this post"}” to your channels.` : "Write a post, check it against each channel, and send it on its way."}
      />
      {missing || !brandId ? (
        <EmptyState
          title={missing ? "That content was not found" : "Add a brand first"}
          hint={missing ? "It may have been deleted, or it belongs to another workspace." : "Posts belong to a brand."}
          action={
            <Link href={missing ? "/publishing" : "/settings"} className="btn-primary inline-flex min-h-[40px] items-center rounded-xl px-4 text-xs">
              {missing ? "Back to Publishing" : "Go to settings"}
            </Link>
          }
        />
      ) : (
        <PostComposer
          key={item?.id ?? brandId}
          accounts={accounts}
          connections={connections}
          brandId={brandId}
          brandName={brandName}
          item={item}
          approvalRequired={approvalRequired}
          canSubmitForReview={reviewLevel >= 2}
          canSelfApprove={selfRes.data === true}
        />
      )}
    </AppShell>
  );
}
