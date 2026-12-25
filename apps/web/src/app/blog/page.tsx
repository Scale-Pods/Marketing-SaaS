import Link from "next/link";
import { Plus } from "lucide-react";
import { blogWordCount } from "@growth-os/shared";
import type { BlogPost } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { blogImageUrls, toBlogContent } from "@/lib/server-only/blog";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { BlogList } from "@/components/blog/BlogList";

export const dynamic = "force-dynamic";

const LIMIT = 200;

export default async function BlogPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  let query = supabase.from("blog_posts").select("*").eq("org_id", org.id);
  if (brand) query = query.eq("brand_id", brand.id);
  const { data, error } = await query.order("updated_at", { ascending: false }).limit(LIMIT);
  // An empty list would read as "nothing written yet".
  if (error) throw new Error("The blog could not be loaded.");
  const rows = (data ?? []) as BlogPost[];
  const urls = await blogImageUrls(supabase, org.id, rows.map((r) => r.cover_asset_id));

  const level = ctx.features.find((f) => f.feature === "blog")?.level ?? "none";
  const canEdit = level === "edit" || level === "full";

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
        title="Blog"
        serifWord="studio"
        subtitle="Write an article once, see it in your brand's design, and get it approved."
        actions={
          canEdit ? (
            <Link href="/blog/new" className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs">
              <Plus className="h-4 w-4" />
              New post
            </Link>
          ) : undefined
        }
      />
      {rows.length === LIMIT && <p role="note" className="panel !p-3 text-xs text-muted-foreground">Showing the {LIMIT} posts changed most recently.</p>}
      <BlogList
        canEdit={canEdit}
        posts={rows.map((r) => ({
          id: r.id,
          title: r.title,
          category: r.category,
          status: r.status,
          updatedAt: r.updated_at,
          words: blogWordCount(toBlogContent(r).body),
          cover: r.cover_asset_id ? (urls[r.cover_asset_id] ?? null) : null,
          brandName: brand ? null : (ctx.brands.find((b) => b.id === r.brand_id)?.name ?? null),
          canDelete: level === "full" || (level === "edit" && r.created_by === ctx.user.id && (r.status === "draft" || r.status === "sent_back")),
        }))}
      />
    </AppShell>
  );
}
