"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Circle, Download, Eye, Globe, ImagePlus, Plus, Send, Trash2, Undo2, X } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { BLOG_TEMPLATES, SITE_KINDS, UPLOAD_RULES, blogChecks, blogWordCount, readingMinutes, slugify, type BlogBrand, type BlogContent, type BlogFaq } from "@growth-os/shared";
import type { BlogPostStatus } from "@growth-os/db";
import { blogImageUrlsAction, decideBlogAction, saveBlogAction, submitBlogAction, withdrawBlogAction } from "@/app/(app)/blog/actions";
import { takeOffWebsiteAction } from "@/app/(app)/blog/site-actions";
import { uploadBlogImage } from "@/lib/client/upload";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { BlogPicturesProvider } from "./BlogPictures";
import { BlogDownload } from "./BlogDownload";
import { BlogFrame, BlogPreviewModal } from "./BlogPreview";
import { BlogPublish, type PostSite } from "./BlogPublish";
import { BlogStatus } from "./BlogStatus";
import { RichText } from "./RichText";

export interface EditedPost {
  id: string;
  slug: string;
  version: number;
  status: BlogPostStatus;
  submittedBy: string | null;
  submitNote: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
}

interface BlogEditorProps {
  /** Null until it is saved for the first time. */
  post: EditedPost | null;
  initial: BlogContent;
  brandId: string;
  brand: BlogBrand;
  imageUrls: Record<string, string>;
  canEdit: boolean;
  /** This person may decide about posts. */
  canApprove: boolean;
  /** The plan asks for a second person, and this one wrote or sent the post. */
  secondPersonNeeded?: boolean;
  /** Connected websites of this brand, with what is there of this post. */
  sites?: PostSite[];
  /** This person may connect a website. */
  canConnect?: boolean;
}

const usedPictures = (c: BlogContent) => [c.coverAssetId, ...c.body.map((b) => (b.type === "image" ? b.assetId : null))].filter((x): x is string => Boolean(x));

export function BlogEditor({ post, initial, brandId, brand, imageUrls, canEdit, canApprove, secondPersonNeeded = false, sites = [], canConnect = false }: BlogEditorProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [takingOff, setTakingOff] = useState<{ id: string; name: string } | null>(null);
  const [content, setContent] = useState(initial);
  const [slug, setSlug] = useState(post?.slug ?? "");
  // The address follows the title until someone writes their own, or the post exists.
  const [ownSlug, setOwnSlug] = useState(post !== null);
  const [saved, setSaved] = useState<Pick<EditedPost, "id" | "version" | "status"> | null>(post);
  const [dirty, setDirty] = useState(false);
  const [urls, setUrls] = useState(imageUrls);
  const [coverBusy, setCoverBusy] = useState(false);
  /** Pictures on their way, in the text or as the cover. Nothing is saved or sent before they have arrived. */
  const [uploads, setUploads] = useState(0);
  const [preview, setPreview] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [asking, setAsking] = useState<"submit" | "send_back" | "approve" | "leave" | null>(null);
  const [note, setNote] = useState("");
  const coverRef = useRef<HTMLInputElement>(null);
  /** Counts changes, so typing during a save is not marked as saved. */
  const changes = useRef(0);

  // A refresh may bring a new status. A new version means someone else changed the text: this page still shows the old
  // one, so it keeps its own number and the next save is refused instead of undoing their work.
  useEffect(() => {
    if (post) setSaved((s) => (s && s.version === post.version ? { ...s, status: post.status } : s));
  }, [post?.version, post?.status]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (patch: Partial<BlogContent>) => {
    changes.current++;
    setDirty(true);
    setContent((c) => ({ ...c, ...patch }));
  };

  const address = ownSlug ? slug : slugify(content.title) || "post";
  const status = saved?.status ?? "draft";
  const checks = blogChecks(content);
  const ready = checks.every((c) => c.ok || !c.required);
  const words = blogWordCount(content.body);

  async function upload(file: File): Promise<string> {
    setUploads((n) => n + 1);
    try {
      const id = await uploadBlogImage(file, brandId);
      const res = await blogImageUrlsAction({ ids: [id] });
      if (res.ok) setUrls((u) => ({ ...u, ...res.data }));
      return id;
    } finally {
      setUploads((n) => n - 1);
    }
  }

  async function addCover(file: File | undefined) {
    if (!file) return;
    setCoverBusy(true);
    try {
      change({ coverAssetId: await upload(file) });
    } catch (e) {
      notify(e instanceof Error ? e.message : "The picture could not be uploaded.", "error");
    } finally {
      setCoverBusy(false);
    }
  }

  /** Returns the saved post, or null when it could not be saved (the reason has been shown). */
  async function save(): Promise<Pick<EditedPost, "id" | "version" | "status"> | null> {
    if (!content.title.trim()) {
      notify("Add a title first.", "error");
      return null;
    }
    const at = changes.current;
    const faqs = content.faqs.filter((f) => f.q.trim() || f.a.trim());
    if (faqs.some((f) => !f.q.trim() || !f.a.trim())) {
      notify("Every question needs an answer. Complete it or remove it.", "error");
      return null;
    }
    const res = await saveBlogAction({ id: saved?.id, version: saved?.version, brandId, ...content, slug: address, faqs });
    if (!res.ok) {
      notify(res.error.message, "error");
      return null;
    }
    if (!saved) {
      setSlug(address);
      setOwnSlug(true);
      // Give the page its own address without loading it again, so nothing being typed is lost.
      window.history.replaceState(null, "", `/blog/${res.data.id}`);
    }
    setSaved(res.data);
    if (at === changes.current) setDirty(false);
    return res.data;
  }

  const saveDraft = () =>
    startTransition(async () => {
      const wasDecided = status === "in_review" || status === "approved";
      const done = await save();
      if (done) notify(wasDecided ? "Saved. It is a draft again and needs a new approval." : "Saved.", "success");
    });

  const openPreview = () =>
    startTransition(async () => {
      const res = await blogImageUrlsAction({ ids: [...new Set(usedPictures(content))] });
      if (res.ok) setUrls((u) => ({ ...u, ...res.data }));
      setPreview(true);
    });

  /** Run one step for the post as it is stored, then reload what the server says about it. */
  const step = (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, next: BlogPostStatus, done: string) =>
    startTransition(async () => {
      const res = await action();
      setAsking(null);
      if (!res.ok) return notify(res.error.message, "error");
      setNote("");
      setSaved((s) => s && { ...s, status: next });
      notify(done, "success");
      router.refresh();
    });

  const submit = () =>
    startTransition(async () => {
      const current = dirty || !saved ? await save() : saved;
      if (!current) return setAsking(null);
      const res = await submitBlogAction({ id: current.id, note });
      setAsking(null);
      if (!res.ok) return notify(res.error.message, "error");
      setNote("");
      setSaved({ ...current, status: "in_review" });
      notify("Sent for approval.", "success");
      router.refresh();
    });

  const decide = (decision: "approve" | "send_back") =>
    saved && step(() => decideBlogAction({ id: saved.id, version: saved.version, decision, note }), decision === "approve" ? "approved" : "sent_back", decision === "approve" ? "Approved." : "Sent back to the writer.");

  const close = () => (dirty ? setAsking("leave") : router.push("/blog"));
  const mayDecide = canApprove && status === "in_review" && saved !== null;

  const setFaq = (i: number, patch: Partial<BlogFaq>) => change({ faqs: content.faqs.map((f, n) => (n === i ? { ...f, ...patch } : f)) });
  const action = "min-h-[40px] whitespace-nowrap !px-3.5 text-xs";

  return (
    <BlogPicturesProvider value={urls}>
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tighter text-foreground md:text-3xl">{content.title.trim() || "New post"}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <BlogStatus status={status} />
            <span>{words} words · {readingMinutes(words)} min read</span>
            {dirty && <span className="font-semibold text-[var(--accent-orange)]">Not saved yet</span>}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" variant="ghost" onClick={close} className={action}><X className="h-4 w-4" />Close</Button>
          <Button type="button" variant="ghost" disabled={isPending} onClick={openPreview} className={action}><Eye className="h-4 w-4" />Preview</Button>
          {canEdit && <Button type="button" variant="ghost" disabled={isPending || uploads > 0 || (!dirty && saved !== null)} onClick={saveDraft} className={action}>Save draft</Button>}
          {canEdit && (status === "draft" || status === "sent_back") && (
            <Button type="button" disabled={isPending || uploads > 0 || !ready} title={uploads > 0 ? "Waiting for a picture to finish uploading" : ready ? undefined : "Add a title and some text first"} onClick={() => setAsking("submit")} className={action}>
              <Send className="h-4 w-4" />Send for approval
            </Button>
          )}
          {canEdit && status === "in_review" && !dirty && saved && (
            <Button type="button" variant="ghost" disabled={isPending} onClick={() => step(() => withdrawBlogAction({ id: saved.id }), "draft", "Taken back. It is a draft again.")} className={action}>
              <Undo2 className="h-4 w-4" />Take back
            </Button>
          )}
        </div>
      </div>

      {status === "sent_back" && post?.decisionNote && (
        <p role="note" className="panel !p-4 text-sm text-foreground">
          <strong>{post.decidedBy ?? "The approver"} sent this back:</strong> {post.decisionNote}
        </p>
      )}
      {status === "approved" && (
        <section aria-label="Approved" className="panel flex flex-col gap-3 !p-4 text-sm text-foreground sm:flex-row sm:items-center">
          <p className="flex-1">
            Approved{post?.decidedBy ? ` by ${post.decidedBy}` : ""}. {canEdit && "If you change anything, it needs a new approval."}
          </p>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" disabled={dirty} title={dirty ? "Save or drop your changes first" : undefined} onClick={() => setDownloading(true)} className={action}>
                <Download className="h-4 w-4" />Download
              </Button>
              <Button type="button" disabled={dirty} title={dirty ? "Save or drop your changes first" : undefined} onClick={() => setPublishing(true)} className={action}>
                <Globe className="h-4 w-4" />Publish to your website
              </Button>
            </div>
          )}
        </section>
      )}
      {sites.some((s) => s.published) && (
        <ul aria-label="On your websites" className="panel space-y-1.5 !p-4 text-sm text-foreground">
          {sites.map(
            ({ id, kind, name, published: p }) =>
              p && (
                <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Globe aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>
                    {p.status === "live" ? "Published on" : "A draft on"} <strong>{name}</strong>
                    {saved && p.version < saved.version && <span className="text-[var(--accent-orange)]"> · an older version{status === "approved" ? ": publish it again to update it" : ""}</span>}
                  </span>
                  {p.status === "live" && p.url && <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-primary underline-offset-2 hover:underline">See it</a>}
                  {p.editUrl && <a href={p.editUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-primary underline-offset-2 hover:underline">Open in {SITE_KINDS[kind]}</a>}
                  {kind === "custom" && canEdit && (
                    <button type="button" onClick={() => setTakingOff({ id, name })} className="text-xs font-semibold text-destructive underline-offset-2 hover:underline">Take off the website</button>
                  )}
                </li>
              ),
          )}
        </ul>
      )}
      <ConfirmDialog
        open={takingOff !== null}
        title={`Take this post off ${takingOff?.name ?? ""}?`}
        message="The website drops it within five minutes. It stays here, and you can publish it again."
        confirmLabel="Take off"
        destructive
        busy={isPending}
        onConfirm={() =>
          takingOff &&
          post &&
          startTransition(async () => {
            const res = await takeOffWebsiteAction({ postId: post.id, siteId: takingOff.id });
            setTakingOff(null);
            if (!res.ok) return notify(res.error.message, "error");
            notify("Taken off the website.", "success");
            router.refresh();
          })
        }
        onCancel={() => setTakingOff(null)}
      />
      {status === "in_review" && (
        <section aria-label="Approval" className="panel flex flex-col gap-3 !p-4 sm:flex-row sm:items-center">
          <div className="flex-1 text-sm text-foreground">
            <p>{post?.submittedBy ? `${post.submittedBy} sent this for approval.` : "This post is waiting for approval."}{post?.submitNote ? ` “${post.submitNote}”` : ""}</p>
            {mayDecide && secondPersonNeeded && <p className="mt-1 text-xs text-muted-foreground">You wrote or sent this post, so someone else has to approve it.</p>}
            {mayDecide && dirty && <p className="mt-1 text-xs text-muted-foreground">Save or drop your changes before deciding.</p>}
          </div>
          {mayDecide && (
            <div className="flex gap-2">
              <Button type="button" variant="ghost" disabled={isPending || dirty} onClick={() => setAsking("send_back")} className={action}>Send back</Button>
              {!secondPersonNeeded && <Button type="button" disabled={isPending || dirty} onClick={() => setAsking("approve")} className={action}>Approve</Button>}
            </div>
          )}
        </section>
      )}

      {!canEdit ? (
        <BlogFrame content={content} brand={brand} imageUrls={urls} className="h-[75vh] w-full rounded-xl border border-border bg-white" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-6">
            <div className="space-y-4">
              <label className="block space-y-1.5">
                <span className="label">Title</span>
                <input className="input !text-lg font-semibold" maxLength={200} value={content.title} onChange={(e) => change({ title: e.target.value })} placeholder="What is this post about?" />
              </label>
              <label className="block space-y-1.5">
                <span className="label">Web address</span>
                <span className="flex items-center gap-2">
                  <span className="shrink-0 text-xs text-muted-foreground">yourwebsite.com/blog/</span>
                  <input
                    className="input !text-xs"
                    maxLength={100}
                    value={address}
                    onChange={(e) => {
                      setOwnSlug(true);
                      changes.current++;
                      setDirty(true);
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-"));
                    }}
                    onBlur={() => ownSlug && setSlug(slugify(slug) || slugify(content.title) || "post")}
                  />
                </span>
              </label>
              <label className="block space-y-1.5">
                <span className="label">Summary</span>
                <textarea className="input !text-sm" rows={2} maxLength={500} value={content.excerpt} onChange={(e) => change({ excerpt: e.target.value })} placeholder="One or two sentences shown under the title and in blog lists" />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="label">Text</span>
              <RichText initial={initial.body} onChange={(body) => change({ body })} onUpload={upload} />
            </div>

            <section aria-labelledby="faq-heading" className="space-y-3">
              <div>
                <h2 id="faq-heading" className="text-sm font-semibold text-foreground">Questions and answers (optional)</h2>
                <p className="text-xs text-muted-foreground">Shown at the end as a list that opens on click. Search engines can read them too.</p>
              </div>
              {content.faqs.map((f, i) => (
                <div key={i} className="panel relative space-y-2 !p-3 !pr-12">
                  <input aria-label={`Question ${i + 1}`} className="input !text-sm" maxLength={300} value={f.q} onChange={(e) => setFaq(i, { q: e.target.value })} placeholder="Question" />
                  <textarea aria-label={`Answer ${i + 1}`} className="input !text-sm" rows={2} maxLength={3000} value={f.a} onChange={(e) => setFaq(i, { a: e.target.value })} placeholder="Answer" />
                  <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => change({ faqs: content.faqs.filter((_, n) => n !== i) })} className="absolute right-2 top-3 p-2 text-muted-foreground hover:text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
              {content.faqs.length < 20 && (
                <Button type="button" variant="ghost" onClick={() => change({ faqs: [...content.faqs, { q: "", a: "" }] })} className={action}><Plus className="h-4 w-4" />Add a question</Button>
              )}
            </section>

            <section aria-labelledby="cta-heading" className="space-y-3">
              <div>
                <h2 id="cta-heading" className="text-sm font-semibold text-foreground">Closing box (optional)</h2>
                <p className="text-xs text-muted-foreground">What the reader should do next. Leave it empty to have no box.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input aria-label="Closing headline" className="input !text-sm" maxLength={200} value={content.cta.title} onChange={(e) => change({ cta: { ...content.cta, title: e.target.value } })} placeholder="Headline" />
                <input aria-label="Closing text" className="input !text-sm" maxLength={400} value={content.cta.text} onChange={(e) => change({ cta: { ...content.cta, text: e.target.value } })} placeholder="One line of text" />
                <input aria-label="Button text" className="input !text-sm" maxLength={60} value={content.cta.label} onChange={(e) => change({ cta: { ...content.cta, label: e.target.value } })} placeholder="Button text" />
                <input aria-label="Button link" className="input !text-sm" maxLength={2000} value={content.cta.url} onChange={(e) => change({ cta: { ...content.cta, url: e.target.value } })} placeholder="Button link, such as example.com/contact" />
              </div>
            </section>
          </div>

          <aside className="space-y-5">
            <section aria-labelledby="look-heading" className="card space-y-3 p-4">
              <h2 id="look-heading" className="text-sm font-semibold text-foreground">Design</h2>
              <div role="radiogroup" aria-label="Template" className="grid grid-cols-2 gap-2">
                {BLOG_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={content.template === t.id}
                    onClick={() => change({ template: t.id })}
                    className={`rounded-xl border p-2.5 text-left ${content.template === t.id ? "border-primary bg-[var(--fill-secondary)]" : "border-border"}`}
                  >
                    <span className="block text-xs font-semibold text-foreground">{t.name}</span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{t.hint}</span>
                  </button>
                ))}
              </div>
              <div role="radiogroup" aria-label="Background" className="flex gap-2">
                {(["light", "dark"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={content.theme === t}
                    onClick={() => change({ theme: t })}
                    className={`flex-1 rounded-lg border px-3 py-1.5 text-xs font-semibold ${content.theme === t ? "border-primary bg-[var(--fill-secondary)] text-foreground" : "border-border text-muted-foreground"}`}
                  >
                    {t === "light" ? "Light" : "Dark"}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">Colours and fonts come from the brand in Business.</p>
            </section>

            <section aria-labelledby="cover-heading" className="card space-y-3 p-4">
              <h2 id="cover-heading" className="text-sm font-semibold text-foreground">Cover picture</h2>
              {content.coverAssetId ? (
                <>
                  {urls[content.coverAssetId] ? (
                    <img src={urls[content.coverAssetId]} alt={content.coverAlt} className="w-full rounded-lg" />
                  ) : (
                    <p className="text-xs text-muted-foreground">The picture is saved but could not be shown.</p>
                  )}
                  <input aria-label="What the cover shows" className="input !text-xs" maxLength={300} value={content.coverAlt} onChange={(e) => change({ coverAlt: e.target.value })} placeholder="Describe the picture" />
                  <Button type="button" variant="ghost" onClick={() => change({ coverAssetId: null, coverAlt: "" })} className={`${action} w-full`}>Remove picture</Button>
                </>
              ) : (
                <button type="button" disabled={coverBusy} onClick={() => coverRef.current?.click()} className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs text-muted-foreground hover:text-foreground">
                  {coverBusy ? <Spinner className="h-5 w-5" /> : <ImagePlus className="h-5 w-5" />}
                  {coverBusy ? "Uploading…" : "Choose a picture"}
                </button>
              )}
              <input
                ref={coverRef}
                type="file"
                aria-label="Cover picture file"
                accept={UPLOAD_RULES["blog-image"].types.join(",")}
                className="hidden"
                onChange={(e) => {
                  void addCover(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </section>

            <section aria-labelledby="details-heading" className="card space-y-3 p-4">
              <h2 id="details-heading" className="text-sm font-semibold text-foreground">Details</h2>
              <label className="block space-y-1.5"><span className="label">Category</span>
                <input className="input !text-xs" maxLength={60} value={content.category} onChange={(e) => change({ category: e.target.value })} placeholder="Such as Guides or News" />
              </label>
              <label className="block space-y-1.5"><span className="label">Author</span>
                <input className="input !text-xs" maxLength={100} value={content.author} onChange={(e) => change({ author: e.target.value })} />
              </label>
            </section>

            <section aria-labelledby="search-heading" className="card space-y-3 p-4">
              <div>
                <h2 id="search-heading" className="text-sm font-semibold text-foreground">On Google (optional)</h2>
                <p className="text-[11px] text-muted-foreground">Left empty, the title and the summary are used.</p>
              </div>
              <label className="block space-y-1.5"><span className="label flex justify-between"><span>Search title</span><span>{content.metaTitle.length}/60</span></span>
                <input className="input !text-xs" maxLength={120} value={content.metaTitle} onChange={(e) => change({ metaTitle: e.target.value })} />
              </label>
              <label className="block space-y-1.5"><span className="label flex justify-between"><span>Search description</span><span>{content.metaDescription.length}/160</span></span>
                <textarea className="input !text-xs" rows={3} maxLength={320} value={content.metaDescription} onChange={(e) => change({ metaDescription: e.target.value })} />
              </label>
            </section>

            <section aria-labelledby="checks-heading" className="card space-y-2 p-4">
              <h2 id="checks-heading" className="text-sm font-semibold text-foreground">Checklist</h2>
              <ul className="space-y-1.5">
                {checks.map((c) => (
                  <li key={c.id} className="flex items-start gap-2 text-xs text-muted-foreground">
                    {c.ok ? <CheckCircle2 aria-label="Done" className="mt-px h-3.5 w-3.5 shrink-0 text-primary" /> : <Circle aria-label="Not yet" className="mt-px h-3.5 w-3.5 shrink-0" />}
                    <span>{c.label}{c.required && !c.ok ? " (needed)" : ""}</span>
                  </li>
                ))}
              </ul>
            </section>
          </aside>
        </div>
      )}

      {status === "approved" && canEdit && saved && <BlogPublish open={publishing} postId={saved.id} version={saved.version} sites={sites} canConnect={canConnect} onClose={() => setPublishing(false)} />}
      {downloading && saved && <BlogDownload postId={saved.id} slug={address} onClose={() => setDownloading(false)} />}
      {preview && <BlogPreviewModal content={content} brand={brand} imageUrls={urls} onClose={() => setPreview(false)} />}

      <Modal open={asking === "submit" || asking === "send_back"} onClose={() => setAsking(null)} title={asking === "submit" ? "Send for approval" : "Send back to the writer"}>
        <label className="block space-y-1.5">
          <span className="label">{asking === "submit" ? "A note for the approver (optional)" : "What should change?"}</span>
          <textarea className="input !text-sm" rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={isPending} onClick={() => setAsking(null)} className={action}>Cancel</Button>
          <Button type="button" loading={isPending} disabled={asking === "send_back" && !note.trim()} onClick={() => (asking === "submit" ? submit() : decide("send_back"))} className={action}>
            {asking === "submit" ? "Send" : "Send back"}
          </Button>
        </div>
      </Modal>
      <ConfirmDialog open={asking === "approve"} title="Approve this post?" message="You approve the text, pictures and design as they are now. Any later change needs a new approval." confirmLabel="Approve" busy={isPending} onConfirm={() => decide("approve")} onCancel={() => setAsking(null)} />
      <ConfirmDialog open={asking === "leave"} title="Leave without saving?" message="Your last changes have not been saved and will be lost." confirmLabel="Leave" destructive onConfirm={() => router.push("/blog")} onCancel={() => setAsking(null)} />
    </BlogPicturesProvider>
  );
}
