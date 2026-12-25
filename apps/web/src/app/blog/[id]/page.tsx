import Link from "next/link";
import type { BlogPost } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { blogAssetIds, blogImageUrls, loadBlogBrand, toBlogContent } from "@/lib/server-only/blog";
import { AppShell } from "@/components/AppShell";
import { BlogEditor } from "@/components/blog/BlogEditor";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BlogPostPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAppContext();
  const { supabase, org } = ctx;
  const { id } = await params;
  const { data, error } = UUID.test(id) ? await supabase.from("blog_posts").select("*").eq("org_id", org.id).eq("id", id).maybeSingle() : { data: null, error: null };
  if (error) throw new Error("This blog post could not be loaded.");
  const row = data as BlogPost | null;
  const brand = row ? ctx.brands.find((b) => b.id === row.brand_id) : null;

  let content: React.ReactNode = (
    <EmptyState
      title="That post is not here"
      hint="It may have been deleted, or it belongs to another workspace."
      action={<Link href="/blog" className="btn-ghost inline-flex min-h-[40px] items-center rounded-xl px-4 text-xs">Back to the blog</Link>}
    />
  );
  if (row && brand) {
    const initial = toBlogContent(row);
    const people = [row.submitted_by, row.decided_by].filter((x): x is string => Boolean(x));
    const [blogBrand, imageUrls, accessRes, selfRes, namesRes, sitesRes, publicationsRes] = await Promise.all([
      loadBlogBrand(supabase, org.id, brand),
      blogImageUrls(supabase, org.id, blogAssetIds(initial)),
      supabase.rpc("my_review_access", { p_org: org.id }),
      supabase.rpc("can_self_approve", { p_org: org.id }),
      people.length ? supabase.from("profiles").select("id, full_name, email").in("id", people) : Promise.resolve({ data: [] as { id: string; full_name: string | null; email: string | null }[] }),
      supabase.from("blog_sites").select("id, kind, name, url, admin_url, status").eq("org_id", org.id).eq("brand_id", row.brand_id).neq("status", "disconnected").order("created_at"),
      supabase.from("blog_publications").select("site_id, remote_id, remote_url, remote_status, version").eq("org_id", org.id).eq("post_id", row.id).not("version", "is", null),
    ]);
    // Without these the page would offer to publish something that is already there.
    if (sitesRes.error || publicationsRes.error) throw new Error("This blog post could not be loaded.");
    const sites = (sitesRes.data ?? []).map((s) => {
      const p = (publicationsRes.data ?? []).find((x) => x.site_id === s.id);
      return {
        id: s.id,
        kind: s.kind,
        name: s.name,
        url: s.url,
        needsReconnect: s.status === "needs_reconnect",
        published: p?.version && p.remote_status ? { version: p.version, status: p.remote_status, url: p.remote_url, editUrl: s.kind === "wordpress" ? `${s.admin_url}post.php?post=${encodeURIComponent(p.remote_id ?? "")}&action=edit` : s.kind === "webflow" ? s.admin_url : null } : null,
      };
    });
    const nameOf = (uid: string | null) => {
      const p = (namesRes.data ?? []).find((n) => n.id === uid);
      return p ? p.full_name?.trim() || p.email || null : null;
    };
    const access = accessRes.data?.[0];
    const level = ctx.features.find((f) => f.feature === "blog")?.level ?? "none";
    // Where a second person is needed, the writer is not offered the button. The database refuses it as well.
    const wrote = [row.submitted_by, row.created_by, row.edited_by].includes(ctx.user.id);
    content = (
      <BlogEditor
        key={row.id}
        post={{
          id: row.id,
          slug: row.slug,
          version: row.version,
          status: row.status,
          submittedBy: nameOf(row.submitted_by),
          submitNote: row.submit_note,
          decidedBy: nameOf(row.decided_by),
          decisionNote: row.decision_note,
        }}
        initial={initial}
        brandId={row.brand_id}
        brand={blogBrand}
        imageUrls={imageUrls}
        canEdit={level === "edit" || level === "full"}
        canApprove={(access?.level ?? 0) >= 3}
        secondPersonNeeded={Boolean(access?.maker_checker) && !selfRes.data && wrote}
        sites={sites}
        canConnect={ctx.role === "owner" || ctx.role === "admin"}
      />
    );
  }

  return (
    <AppShell
      currentOrg={org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      {content}
    </AppShell>
  );
}
