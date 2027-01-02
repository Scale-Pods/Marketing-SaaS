"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarCheck, Coins, PencilLine, Sparkles, TrendingUp } from "lucide-react";
import { BLOG_GOALS, BLOG_LENGTHS, BLOG_TONES, ESTIMATED_CREDITS, blogBriefSchema, splitKeywords, type BlogBrief, creditsText } from "@growth-os/shared";
import { startBlogDraftAction } from "@/app/(app)/blog/actions";
import { useJob } from "@/lib/use-job";
import { JobProgress } from "@/components/JobProgress";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

/** A trend or a planned post that can be written about. */
export interface DraftIdea {
  source: Exclude<BlogBrief["source"], { kind: "topic" }>;
  title: string;
}

interface BlogDraftFormProps {
  brandId: string;
  brandName: string;
  /** From the business profile, to start from. */
  reader: string;
  website: string;
  trends: DraftIdea[];
  planned: DraftIdea[];
  /** The answers of the draft this page was opened for, so nothing has to be typed again after a failure. */
  earlier: BlogBrief | null;
  jobId: string | null;
  canDraft: boolean;
}

const COST = ESTIMATED_CREDITS["blog.draft"] ?? 1;
const SOURCES = [
  { kind: "topic", label: "My own topic", Icon: PencilLine },
  { kind: "trend", label: "From Trends", Icon: TrendingUp },
  { kind: "strategy", label: "From Strategy", Icon: CalendarCheck },
] as const;
const sameIdea = (a: BlogBrief["source"], b: BlogBrief["source"]) => JSON.stringify(a) === JSON.stringify(b);

interface ChoicesProps<T extends string> {
  label: string;
  options: readonly { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (id: T) => void;
}

/** One answer out of a few, as buttons: quicker than typing, and always an answer we can use. */
function Choices<T extends string>({ label, options, value, onChange }: ChoicesProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-xl border p-3 text-left transition-colors ${value === o.id ? "border-primary bg-[var(--fill-secondary)]" : "border-border hover:bg-[var(--fill-tertiary)]"}`}
        >
          <span className="block text-sm font-semibold text-foreground">{o.label}</span>
          {o.hint && <span className="mt-0.5 block text-xs text-muted-foreground">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function BlogDraftForm({ brandId, brandName, reader, website, trends, planned, earlier, jobId: openJob, canDraft }: BlogDraftFormProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [jobId, setJobId] = useState(openJob);
  const { job } = useJob(jobId);
  const [brief, setBrief] = useState<BlogBrief>(
    earlier ?? { source: { kind: "topic" }, topic: "", goal: "teach", reader, length: "medium", tone: "brand", points: "", keywords: [], link: website, questions: true, closing: true },
  );
  const [keywords, setKeywords] = useState((earlier?.keywords ?? []).join(", "));
  const set = (patch: Partial<BlogBrief>) => setBrief((b) => ({ ...b, ...patch }));

  // The draft is ready: open it in the editor.
  const postId = job?.status === "done" ? (job.output_ref as { blogPostId?: unknown } | null)?.blogPostId : null;
  useEffect(() => {
    if (typeof postId === "string") router.replace(`/blog/${postId}`);
  }, [postId, router]);

  function pickSource(kind: (typeof SOURCES)[number]["kind"]) {
    if (kind === "topic") return set({ source: { kind: "topic" } });
    const first = (kind === "trend" ? trends : planned)[0];
    if (first) set({ source: first.source, topic: first.title.slice(0, 500) });
  }

  function start() {
    const answers = blogBriefSchema.safeParse({ ...brief, keywords: splitKeywords(keywords) });
    if (!answers.success) return notify(answers.error.issues[0]?.message ?? "Please check your answers.", "error");
    startTransition(async () => {
      const res = await startBlogDraftAction({ brandId, brief: answers.data });
      if (!res.ok) return notify(res.error.message, "error");
      setJobId(res.data.jobId);
      // Its own address, so the page can be closed and opened again while the draft is written.
      window.history.replaceState(null, "", `/blog/draft?job=${res.data.jobId}`);
      window.scrollTo({ top: 0 });
    });
  }

  const failed = job?.status === "failed" || job?.status === "canceled";
  if (jobId && !failed) {
    return (
      <div className="max-w-2xl space-y-4">
        <JobProgress jobId={jobId} label={`Writing “${brief.topic}”`} />
        <p className="text-sm text-muted-foreground">
          This usually takes under a minute. You can leave this page: the draft will be in your{" "}
          <Link href="/blog" className="font-semibold text-primary hover:underline">blog list</Link>.
        </p>
      </div>
    );
  }

  const ideas = brief.source.kind === "trend" ? trends : brief.source.kind === "strategy" ? planned : [];
  const chosen = ideas.findIndex((i) => sameIdea(i.source, brief.source));
  const heading = "text-sm font-semibold text-foreground";

  return (
    <form
      className="max-w-4xl space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        start();
      }}
    >
      {failed && (
        <p role="alert" className="panel !p-4 text-sm text-destructive">
          {job?.error_message ?? "The draft could not be written. Nothing was charged."} Your answers are still here.
        </p>
      )}

      <section className="card space-y-4 p-5" aria-labelledby="q-topic">
        <h2 id="q-topic" className={heading}>1. What is it about?</h2>
        <div role="radiogroup" aria-label="Where the idea comes from" className="flex flex-wrap gap-2">
          {SOURCES.map(({ kind, label, Icon }) => {
            const empty = (kind === "trend" && trends.length === 0) || (kind === "strategy" && planned.length === 0);
            return (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={brief.source.kind === kind}
                disabled={empty}
                title={empty ? (kind === "trend" ? "No trends for this brand yet" : "No finished strategy for this brand yet") : undefined}
                onClick={() => pickSource(kind)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${brief.source.kind === kind ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-white" : "border-border bg-[var(--fill-secondary)] text-foreground"}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>
        {brief.source.kind !== "topic" && (
          <label className="block space-y-1.5">
            <span className="label">{brief.source.kind === "trend" ? "Trend" : "Planned post"}</span>
            <select
              className="input !text-sm"
              value={chosen}
              onChange={(e) => {
                const idea = ideas[Number(e.target.value)];
                if (idea) set({ source: idea.source, topic: idea.title.slice(0, 500) });
              }}
            >
              {chosen < 0 && <option value={-1}>Chosen earlier</option>}
              {ideas.map((idea, i) => (
                <option key={i} value={i}>{idea.title}</option>
              ))}
            </select>
          </label>
        )}
        <label className="block space-y-1.5">
          <span className="label">Topic</span>
          <textarea className="input !text-sm" rows={2} maxLength={500} value={brief.topic} onChange={(e) => set({ topic: e.target.value })} placeholder="Such as: how a small team can plan a product launch in a week" />
        </label>
      </section>

      <section className="card space-y-3 p-5" aria-labelledby="q-goal">
        <h2 id="q-goal" className={heading}>2. What should it do?</h2>
        <Choices label="Goal" options={BLOG_GOALS} value={brief.goal} onChange={(goal) => set({ goal })} />
      </section>

      <section className="card space-y-3 p-5" aria-labelledby="q-reader">
        <h2 id="q-reader" className={heading}>3. Who is it for?</h2>
        <textarea aria-labelledby="q-reader" className="input !text-sm" rows={2} maxLength={500} value={brief.reader} onChange={(e) => set({ reader: e.target.value })} placeholder="Such as: owners of small online shops" />
        {reader && <p className="text-xs text-muted-foreground">Filled in from {brandName}&apos;s business profile. Change it for this post if you like.</p>}
      </section>

      <section className="card space-y-4 p-5" aria-labelledby="q-style">
        <h2 id="q-style" className={heading}>4. How long, and in what style?</h2>
        <Choices label="Length" options={BLOG_LENGTHS} value={brief.length} onChange={(length) => set({ length })} />
        <Choices label="Style" options={BLOG_TONES} value={brief.tone} onChange={(tone) => set({ tone })} />
      </section>

      <section className="card space-y-4 p-5" aria-labelledby="q-include">
        <h2 id="q-include" className={heading}>5. What must be in it? (optional)</h2>
        <label className="block space-y-1.5">
          <span className="label">Key points</span>
          <textarea className="input !text-sm" rows={3} maxLength={2000} value={brief.points} onChange={(e) => set({ points: e.target.value })} placeholder="One on each line" />
          <span className="block text-xs text-muted-foreground">Percentages, prices and results are only used when they are in the brand&apos;s approved facts.</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="label">Words people search for</span>
            <input className="input !text-sm" maxLength={500} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="launch plan, product launch" />
          </label>
          <label className="block space-y-1.5">
            <span className="label">Page to send readers to</span>
            <input className="input !text-sm" maxLength={2000} value={brief.link} onChange={(e) => set({ link: e.target.value })} placeholder="example.com/contact" />
          </label>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-foreground">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={brief.questions} onChange={(e) => set({ questions: e.target.checked })} /> Questions and answers at the end
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={brief.closing} onChange={(e) => set({ closing: e.target.checked })} /> Closing box with a button
          </label>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Coins className="h-3.5 w-3.5 text-primary" /> Costs about {creditsText(COST)}. Nothing is charged if it fails.
        </span>
        <Link href="/blog" className="btn-ghost min-h-[40px] text-xs">Cancel</Link>
        <Button type="submit" loading={isPending} disabled={!canDraft || brief.topic.trim().length < 5} className="min-h-[40px]">
          <Sparkles className="h-4 w-4" /> Write the draft
        </Button>
      </div>
    </form>
  );
}
