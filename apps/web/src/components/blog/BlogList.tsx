"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";
import { FileText, Trash2 } from "lucide-react";
import type { BlogPostStatus } from "@growth-os/db";
import { deleteBlogAction } from "@/app/(app)/blog/actions";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { BLOG_STATUS, BlogStatus } from "./BlogStatus";

interface ListedPost {
  id: string;
  title: string;
  category: string;
  status: BlogPostStatus;
  /** Public on a connected website. */
  live: boolean;
  /** On a website that reads its posts from us, so deleting removes it there too. */
  goesWithIt: boolean;
  /** On WordPress or Webflow, which keep their own copy. */
  staysThere: boolean;
  updatedAt: string;
  words: number;
  cover: string | null;
  /** Shown when posts of several brands are listed together. */
  brandName: string | null;
  canDelete: boolean;
}

const FILTERS = ["all", "draft", "in_review", "sent_back", "approved"] as const;

export function BlogList({ posts, canEdit }: { posts: ListedPost[]; canEdit: boolean }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [deleting, setDeleting] = useState<ListedPost | null>(null);
  // "3 minutes ago" depends on the moment, which server and browser do not share.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const shown = filter === "all" ? posts : posts.filter((p) => p.status === filter);

  function remove(post: ListedPost) {
    startTransition(async () => {
      const res = await deleteBlogAction({ id: post.id });
      setDeleting(null);
      if (!res.ok) return notify(res.error.message, "error");
      notify("Deleted.", "success");
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {FILTERS.map((f) => {
          const active = filter === f;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(f)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                active ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-white" : "border-border bg-[var(--fill-secondary)] text-foreground"
              }`}
            >
              {f === "all" ? "All" : BLOG_STATUS[f].label}
              <span className={`rounded-full px-1.5 text-[10px] ${active ? "bg-white/25" : "bg-[var(--fill-tertiary)]"}`}>{f === "all" ? posts.length : posts.filter((p) => p.status === f).length}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-7 w-7" />}
          title={posts.length === 0 ? "No blog posts yet" : "Nothing matches this filter"}
          hint={posts.length === 0 ? "Write your first article and see it in your brand's design." : undefined}
          action={
            posts.length === 0 && canEdit ? (
              <Link href="/blog/new" className="btn-primary inline-flex min-h-[40px] items-center rounded-xl px-4 text-xs">Write a post</Link>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {shown.map((p) => (
            <li key={p.id} className="card relative flex flex-col overflow-hidden" data-hover>
              <Link href={`/blog/${p.id}`} className="flex flex-1 flex-col">
                {p.cover ? (
                  <img src={p.cover} alt="" className="h-36 w-full object-cover" />
                ) : (
                  <span className="flex h-36 w-full items-center justify-center bg-[var(--fill-tertiary)] text-muted-foreground">
                    <FileText className="h-6 w-6" />
                  </span>
                )}
                <span className="flex flex-1 flex-col gap-2 p-4 pr-12">
                  <span className="flex flex-wrap gap-1.5"><BlogStatus status={p.status} />{p.live && <Badge tone="green">On your website</Badge>}</span>
                  <span className="line-clamp-2 text-sm font-semibold text-foreground">{p.title}</span>
                  <span className="mt-auto text-xs text-muted-foreground">
                    {[p.brandName, p.category, `${p.words} words`, mounted ? `changed ${formatDistanceToNowStrict(new Date(p.updatedAt), { addSuffix: true })}` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </Link>
              {p.canDelete && (
                <button type="button" onClick={() => setDeleting(p)} aria-label={`Delete ${p.title}`} className="absolute bottom-3 right-3 rounded-lg p-2 text-muted-foreground hover:text-destructive">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.title ?? ""}”?`}
        message={`The post is removed for everyone in the workspace. It cannot be undone.${deleting?.goesWithIt ? " It also disappears from your own website." : ""}${deleting?.staysThere ? " It stays on WordPress or Webflow: delete it there as well if you want it gone." : ""}`}
        confirmLabel="Delete for good"
        destructive
        busy={isPending}
        onConfirm={() => deleting && remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
