"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Send } from "lucide-react";
import { SITE_KINDS, type SiteKind } from "@growth-os/shared";
import { JobProgress } from "@/components/JobProgress";
import { publishBlogAction, showOnWebsiteAction } from "@/app/(app)/blog/site-actions";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useJob } from "@/lib/use-job";

/** A connected website and what is there of this post. */
export interface PostSite {
  id: string;
  kind: SiteKind;
  name: string;
  url: string;
  needsReconnect: boolean;
  /** Null when this post was never sent there. */
  /** `editUrl` is where it can be changed there. A website that reads its posts from us has no such place. */
  published: { version: number; status: "live" | "draft"; url: string | null; editUrl: string | null } | null;
}

interface BlogPublishProps {
  /** Stays on the page while closed, so a post that is on its way is still followed. */
  open: boolean;
  postId: string;
  version: number;
  sites: PostSite[];
  canConnect: boolean;
  onClose: () => void;
}

export function BlogPublish({ open, postId, version, sites, canConnect, onClose }: BlogPublishProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [siteId, setSiteId] = useState((sites.find((s) => !s.needsReconnect) ?? sites[0])?.id ?? null);
  const [live, setLive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const { job, finished } = useJob(jobId);
  const site = sites.find((s) => s.id === siteId) ?? null;
  const there = site?.published ?? null;
  const system = site ? SITE_KINDS[site.kind] : "";
  const result = job?.status === "done" ? (job.output_ref as { url: string | null; live: boolean } | null) : null;
  // A website the customer built reads its posts from us: nothing is sent, so there is no job to wait for.
  const own = site?.kind === "custom";
  const [done, setDone] = useState<string | null>(null);

  // The page behind this window lists where the post is.
  useEffect(() => {
    if (!finished) return;
    router.refresh();
    if (!open) notify(job?.status === "done" ? "Your post was sent to the website." : (job?.error_message ?? "The post could not be sent to the website."), job?.status === "done" ? "success" : "error");
  }, [finished]);
  // Opened again after it was done: start over.
  useEffect(() => {
    if (open && finished) setJobId(null);
    if (open) setDone(null);
  }, [open]);

  const show = () =>
    site &&
    startTransition(async () => {
      setError(null);
      const res = await showOnWebsiteAction({ postId, siteId: site.id, version });
      if (!res.ok) return setError(res.error.message);
      setDone(res.data.url);
      router.refresh();
    });

  const publish = () =>
    site &&
    startTransition(async () => {
      setError(null);
      const res = await publishBlogAction({ postId, siteId: site.id, version, live: goLive });
      if (res.ok) setJobId(res.data.jobId);
      else setError(res.error.message);
    });

  const button = "min-h-[40px] text-xs";
  const link = `btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3.5 ${button}`;
  const isPublic = there?.status === "live";
  const goLive = isPublic || live;
  const choices = [
    { live: true, name: "Publish now", hint: "Everyone can read it right away" },
    { live: false, name: there ? "Update the draft" : "Send as a draft", hint: `Look at it in ${system} first, and publish it there yourself` },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Publish to your website" size="lg">
      {!site ? (
        <EmptyState
          title="No website is connected to this brand"
          hint={canConnect ? "Connect your website once, then publish with one click." : "Ask an owner or admin to connect your website in Channels."}
          action={canConnect ? <Link href="/settings/channels#websites" className={`btn-primary inline-flex items-center rounded-xl px-4 ${button}`}>Connect a website</Link> : undefined}
        />
      ) : done !== null ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground">Your post is ready for the website. It shows there within five minutes.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <a href={done} target="_blank" rel="noopener noreferrer" className={link}><ExternalLink className="h-4 w-4" />See it</a>
            <Button type="button" onClick={onClose} className={button}>Done</Button>
          </div>
        </div>
      ) : jobId ? (
        <div className="space-y-4">
          <JobProgress jobId={jobId} label={site.name} onRetry={() => setJobId(null)} />
          {result && <p className="text-sm text-foreground">{result.live ? "Your post is on the website." : `It is a draft in ${system}. Check it there and publish it when you are ready.`}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {result && there && (
              <>
                {result.live && result.url && <a href={result.url} target="_blank" rel="noopener noreferrer" className={link}><ExternalLink className="h-4 w-4" />See it</a>}
                {there.editUrl && <a href={there.editUrl} target="_blank" rel="noopener noreferrer" className={link}><ExternalLink className="h-4 w-4" />Open in {system}</a>}
              </>
            )}
            <Button type="button" onClick={onClose} className={button}>{finished ? "Done" : "Close"}</Button>
          </div>
          {!finished && <p className="text-right text-xs text-muted-foreground">You can close this window. It carries on by itself.</p>}
        </div>
      ) : (
        <div className="space-y-4">
          {sites.length > 1 ? (
            <label className="block space-y-1.5">
              <span className="label">Website</span>
              <select className="input !text-sm" value={site.id} onChange={(e) => setSiteId(e.target.value)}>
                {sites.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.url.replace("https://", "")})</option>)}
              </select>
            </label>
          ) : (
            <p className="text-sm text-foreground">To <strong>{site.name}</strong> <span className="text-muted-foreground">({site.url.replace("https://", "")})</span></p>
          )}
          {site.needsReconnect ? (
            <p role="alert" className="text-sm text-destructive">
              This website no longer accepts our login. {canConnect ? <Link href="/settings/channels#websites" className="font-semibold underline">Connect it again</Link> : "Ask an owner or admin to connect it again in Channels."}
            </p>
          ) : own ? (
            <p className="text-sm text-foreground">
              {there ? "It is on your website. Updating puts this approved version there within five minutes." : "Your website shows it within five minutes, in the design you see in the preview."}
            </p>
          ) : (
            <>
              {isPublic ? (
                <p className="text-sm text-foreground">It is already public there. Readers see the new version right away.</p>
              ) : (
                <div role="radiogroup" aria-label="How to publish" className="grid gap-2 sm:grid-cols-2">
                  {choices.map((c) => (
                    <button key={String(c.live)} type="button" role="radio" aria-checked={live === c.live} onClick={() => setLive(c.live)} className={`rounded-xl border p-3 text-left transition-colors ${live === c.live ? "border-primary bg-[var(--fill-secondary)]" : "border-border hover:bg-[var(--fill-tertiary)]"}`}>
                      <span className="block text-sm font-semibold text-foreground">{c.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{c.hint}</span>
                    </button>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                The post takes the look of your website: its fonts, colours and layout. {there && <strong className="text-foreground">Changes made to this post in {system} are replaced.</strong>}
              </p>
            </>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={isPending} onClick={onClose} className={button}>Cancel</Button>
            <Button type="button" loading={isPending} disabled={site.needsReconnect} onClick={own ? show : publish} className={button}><Send className="h-4 w-4" />{isPublic ? "Update the post" : own || live ? "Publish now" : `Send to ${system}`}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
