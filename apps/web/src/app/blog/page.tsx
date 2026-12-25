import Link from "next/link";
import { Plus, Sparkles } from "lucide-react";
import { blogBriefSchema, blogWordCount } from "@growth-os/shared";
import type { BlogPost } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { blogImageUrls, toBlogContent } from "@/lib/server-only/blog";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { BlogList } from "@/components/blog/BlogList";
import { BlogWriting } from "@/components/blog/BlogWriting";

export const dynamic = "force-dynamic";

const LIMIT = 200;

export default async function BlogPage() {
  const ctx = await getAppContext();
  const { supabase, org, brand } = ctx;
  let query = supabase.from("blog_posts").select("*").eq("org_id", org.id);
  // The newest AI drafts. One that is ready is a post in the list below; the rest are shown above it.
  let jobsQuery = supabase.from("jobs").select("id, status, input_ref").eq("org_id", org.id).eq("kind", "blog.draft").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
  if (brand) {
    query = query.eq("brand_id", brand.id);
    jobsQuery = jobsQuery.eq("brand_id", brand.id);
  }
  const [{ data, error }, jobsRes, liveRes] = await Promise.all([
    query.order("updated_at", { ascending: false }).limit(LIMIT),
    jobsQuery.order("created_at", { ascending: false }).limit(5),
    supabase.from("blog_publications").select("post_id, live_slug").eq("org_id", org.id).eq("remote_status", "live"),
  ]);
  // An empty list would read as "nothing written yet".
  if (error) throw new Error("The blog could not be loaded.");
  const rows = (data ?? []) as BlogPost[];
  const live = new Set((liveRes.data ?? []).map((p) => p.post_id));
  // Sites that read their posts from us lose a post when it is deleted here; the others keep their copy.
  const readFromHere = new Set((liveRes.data ?? []).filter((p) => p.live_slug).map((p) => p.post_id));
  const keptThere = new Set((liveRes.data ?? []).filter((p) => !p.live_slug).map((p) => p.post_id));
  const urls = await blogImageUrls(supabase, org.id, rows.map((r) => r.cover_asset_id));

  const level = ctx.features.find((f) => f.feature === "blog")?.level ?? "none";
  const canEdit = level === "edit" || level === "full";
  const canDraft = level === "full"; // spends credits
  // A failure is shown until another draft is started, so it cannot go unnoticed or pile up.
  const writing = (jobsRes.data ?? [])
    .filter((j, i) => j.status === "queued" || j.status === "running" || (i === 0 && j.status === "failed"))
    .map((j) => {
      const brief = blogBriefSchema.safeParse(j.input_ref);
      return { id: j.id, failed: j.status === "failed", topic: brief.success ? brief.data.topic : "New post" };
    });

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
        subtitle="Write an article once, see it in your brand's design, get it approved and publish it."
        actions={
          canEdit ? (
            <>
              <Link href="/blog/new" className={`${canDraft ? "btn-ghost" : "btn-primary"} inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs`}>
                <Plus className="h-4 w-4" />
                New post
              </Link>
              {canDraft && (
                <Link href="/blog/draft" className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs">
                  <Sparkles className="h-4 w-4" />
                  Draft with AI
                </Link>
              )}
            </>
          ) : undefined
        }
      />
      {rows.length === LIMIT && <p role="note" className="panel !p-3 text-xs text-muted-foreground">Showing the {LIMIT} posts changed most recently.</p>}
      {writing.map((w) => (
        <BlogWriting key={w.id} jobId={w.id} topic={w.topic} failed={w.failed} />
      ))}
      <BlogList
        canEdit={canEdit}
        posts={rows.map((r) => ({
          id: r.id,
          title: r.title,
          category: r.category,
          status: r.status,
          live: live.has(r.id),
          goesWithIt: readFromHere.has(r.id),
          staysThere: keptThere.has(r.id),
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
