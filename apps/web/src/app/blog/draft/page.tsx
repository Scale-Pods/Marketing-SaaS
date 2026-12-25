import { redirect } from "next/navigation";
import { blogBriefSchema } from "@growth-os/shared";
import type { Job, Strategy, TrendSignal } from "@growth-os/db";
import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { BlogDraftForm, type DraftIdea } from "@/components/blog/BlogDraftForm";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BlogDraftPage({ searchParams }: { searchParams: Promise<{ job?: string | string[] }> }) {
  const ctx = await getAppContext();
  const { supabase, org } = ctx;
  const { job: jobParam } = await searchParams;
  const level = ctx.features.find((f) => f.feature === "blog")?.level ?? "none";

  // A draft being written (or one that failed) keeps its own address, so the page can be left and opened again.
  let job: Job | null = null;
  if (typeof jobParam === "string" && UUID.test(jobParam)) {
    const { data } = await supabase.from("jobs").select("*").eq("org_id", org.id).eq("id", jobParam).eq("kind", "blog.draft").maybeSingle();
    job = data as Job | null;
    const postId = (job?.output_ref as { blogPostId?: unknown } | null)?.blogPostId;
    if (job?.status === "done" && typeof postId === "string") redirect(`/blog/${postId}`);
  }
  if (level !== "full" && !job) redirect("/blog");

  const brand = ctx.brands.find((b) => b.id === job?.brand_id) ?? ctx.brand ?? ctx.brands[0] ?? null;
  let content = <EmptyState title="Add a brand first" hint="A blog post is written for one brand, in its voice." />;
  if (brand) {
    const [profileRes, signalsRes, strategiesRes] = await Promise.all([
      supabase.from("brand_profiles").select("target_audience, website_url").eq("org_id", org.id).eq("brand_id", brand.id).maybeSingle(),
      supabase.from("trend_signals").select("id, topic, relevance_score").eq("org_id", org.id).eq("brand_id", brand.id).order("created_at", { ascending: false }).order("relevance_score", { ascending: false }).limit(30),
      supabase.from("strategies").select("id, content_calendar").eq("org_id", org.id).eq("brand_id", brand.id).in("status", ["completed", "approved"]).order("created_at", { ascending: false }).limit(3),
    ]);
    const trends = ((signalsRes.data ?? []) as Pick<TrendSignal, "id" | "topic">[]).map((s): DraftIdea => ({ source: { kind: "trend", signalId: s.id }, title: s.topic }));
    const planned = ((strategiesRes.data ?? []) as Pick<Strategy, "id" | "content_calendar">[]).flatMap((s) =>
      (s.content_calendar ?? []).map((c, index): DraftIdea => ({ source: { kind: "strategy", strategyId: s.id, index }, title: c.title })),
    );
    const earlier = blogBriefSchema.safeParse(job?.input_ref);
    content = (
      <BlogDraftForm
        key={job?.id ?? brand.id}
        brandId={brand.id}
        brandName={brand.name}
        reader={(profileRes.data?.target_audience ?? "").slice(0, 500)}
        website={profileRes.data?.website_url ?? ""}
        trends={trends}
        planned={planned.slice(0, 40)}
        earlier={earlier.success ? earlier.data : null}
        jobId={job?.id ?? null}
        canDraft={level === "full"}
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
      <PageHeader title="Draft with" serifWord="AI" subtitle="Answer a few questions and get a first draft. You edit it and get it approved like any other post." />
      {content}
    </AppShell>
  );
}
