import { redirect } from "next/navigation";
import { EMPTY_CTA, type BlogContent } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { loadBlogBrand } from "@/lib/server-only/blog";
import { AppShell } from "@/components/AppShell";
import { BlogEditor } from "@/components/blog/BlogEditor";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

export default async function NewBlogPostPage() {
  const ctx = await getAppContext();
  const level = ctx.features.find((f) => f.feature === "blog")?.level ?? "none";
  if (level !== "edit" && level !== "full") redirect("/blog");
  const brand = ctx.brand ?? ctx.brands[0] ?? null;

  const empty: BlogContent = {
    title: "", category: "", author: ctx.profile?.full_name ?? "", excerpt: "", metaTitle: "", metaDescription: "", coverAssetId: null, coverAlt: "",
    body: [], faqs: [], cta: EMPTY_CTA, template: "classic", theme: "light",
  };

  return (
    <AppShell
      currentOrg={ctx.org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      {brand ? (
        <BlogEditor post={null} initial={empty} brandId={brand.id} brand={await loadBlogBrand(ctx.supabase, ctx.org.id, brand)} imageUrls={{}} canEdit canApprove={false} />
      ) : (
        <EmptyState title="Add a brand first" hint="A blog post is written for one brand and uses its colours and fonts." />
      )}
    </AppShell>
  );
}
