"use client";

import React, { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { AlertCircle, Calendar, CheckCircle2, FileText, Globe, Hash, Image as ImageIcon, Paperclip, Send, Video, X } from "lucide-react";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { createManualContentAction, postNowAction, savePostsAction } from "@/app/publishing/actions";
import { createClient } from "@/lib/supabase/client";
import type { SocialConnectionRow } from "@/components/channels/ChannelsClient";
import { PLATFORM_LIMITS, UPLOAD_RULES, validatePostContent, type MediaKindKey, type PlatformKey } from "@growth-os/shared";
import type { SocialAccount } from "@growth-os/db";

/** An existing content item being published: what will be sent, and whether it may be sent yet. */
export interface ComposerItem {
  id: string;
  title: string | null;
  /** Exactly the text the database will copy onto each post. */
  caption: string;
  /** Null when it can be published; otherwise why not. The database enforces the same rule. */
  blockedReason: string | null;
  media: { kind: MediaKindKey; url: string | null }[];
}

interface PostComposerProps {
  accounts: SocialAccount[];
  connections?: SocialConnectionRow[];
  brandId: string;
  brandName: string;
  item: ComposerItem | null;
  /** True on plans where a post must be approved before it can be published. */
  approvalRequired: boolean;
  canSubmitForReview: boolean;
  /** True only while this person is the one and only possible approver in the workspace. */
  canSelfApprove: boolean;
}

interface ComposerChannel {
  kind: "account" | "connection";
  id: string;
  platform: string;
  displayName: string;
  usable: boolean;
  statusHint: string | null;
}

interface Upload {
  assetId: string;
  name: string;
  kind: MediaKindKey;
  previewUrl: string;
}

type Done = { title: string; detail: string; href: string; linkLabel: string };

const MAX_FILES = 10;
const MAX_TEXT = 5000;

const PICKERS = [
  { kind: "image", upload: "post-image", label: "Add image", Icon: ImageIcon },
  { kind: "video", upload: "post-video", label: "Add video", Icon: Video },
  { kind: "pdf", upload: "pdf", label: "Add PDF", Icon: FileText },
] as const;

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Presign, PUT straight to storage, then let the server check the file and record it. */
async function uploadFile(file: File, kind: (typeof PICKERS)[number]["upload"], brandId: string): Promise<string> {
  const rule = UPLOAD_RULES[kind];
  if (!rule.types.includes(file.type)) throw new Error(`${file.name}: that file type is not allowed.`);
  if (file.size > rule.maxBytes) throw new Error(`${file.name} is over ${Math.round(rule.maxBytes / (1024 * 1024))} MB.`);
  const pre = await fetch("/api/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, contentType: file.type, size: file.size, brandId }),
  });
  const preJson = (await pre.json()) as { data?: { key: string; url: string; headers: Record<string, string> }; error?: { message: string } };
  if (!pre.ok || !preJson.data) throw new Error(preJson.error?.message ?? "Could not start the upload.");
  const put = await fetch(preJson.data.url, { method: "PUT", headers: preJson.data.headers, body: file });
  if (!put.ok) throw new Error("The upload did not finish. Please try again.");
  const conf = await fetch("/api/uploads/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: preJson.data.key }),
  });
  const confJson = (await conf.json()) as { data?: { assetId: string }; error?: { message: string } };
  if (!conf.ok || !confJson.data) throw new Error(confJson.error?.message ?? "The file did not pass our checks.");
  return confJson.data.assetId;
}

export function PostComposer({ accounts, connections = [], brandId, brandName, item, approvalRequired, canSubmitForReview, canSelfApprove }: PostComposerProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const channels: ComposerChannel[] = [
    ...connections.map((c): ComposerChannel => ({
      kind: "connection",
      id: c.id,
      platform: c.platform,
      displayName: c.account_name || c.account_id,
      usable: c.status === "connected" && c.platform === "linkedin",
      statusHint:
        c.status !== "connected"
          ? "Reconnect to use"
          : c.platform !== "linkedin"
            ? "Publishing coming soon"
            : null,
    })),
    ...accounts.map((a): ComposerChannel => ({
      kind: "account",
      id: a.id,
      platform: a.platform,
      displayName: a.display_name,
      usable: a.status === "active",
      statusHint: a.status !== "active" ? "Reconnect to use" : null,
    })),
  ];
  const [selectedIds, setSelectedIds] = useState<string[]>(() => channels.filter((c) => c.usable).slice(0, 1).map((c) => c.id));
  const [text, setText] = useState("");
  const [hashtagInput, setHashtagInput] = useState("");
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pickKind = useRef<(typeof PICKERS)[number]>(PICKERS[0]);

  // The browser's own time zone and "now": set after mounting so server and browser render the same first frame.
  const [timeZone, setTimeZone] = useState("");
  const [minTime, setMinTime] = useState("");
  const [when, setWhen] = useState("");
  useEffect(() => {
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "your local time");
    setMinTime(toLocalInput(new Date(Date.now() + 5 * 60 * 1000)));
    setWhen(toLocalInput(new Date(Date.now() + 60 * 60 * 1000)));
  }, []);

  /** A typed post on an approval plan is reviewed first; it is published from the approved content afterwards. */
  const reviewFirst = !item && approvalRequired;
  const typedText = [text.trim(), hashtags.join(" ")].filter(Boolean).join("\n\n");
  const caption = item ? item.caption : typedText;
  const media: { kind: MediaKindKey; url: string | null }[] = item ? item.media : uploads.map((u) => ({ kind: u.kind, url: u.previewUrl }));
  const kinds = media.map((m) => m.kind);

  const selected = channels.filter((c) => selectedIds.includes(c.id));
  const selectedAccounts = selected.filter((c) => c.kind === "account");
  const selectedConnections = selected.filter((c) => c.kind === "connection");
  const hasOAuthSelection = selectedConnections.length > 0;
  const checks = selected.map((account) => {
    const platform = account.platform as PlatformKey;
    const rule = PLATFORM_LIMITS[platform];
    return { account, max: rule?.captionMax ?? 0, check: validatePostContent(platform, caption, kinds) };
  });
  const allFit = checks.every((c) => c.check.ok);
  const hasContent = caption.trim().length > 0 || media.length > 0;
  const tooLong = caption.length > MAX_TEXT;
  const tooSoon = Boolean(when && minTime && when < minTime);
  const busy = isPending || uploading;

  const canSaveDraft = !busy && selectedAccounts.length > 0 && !hasOAuthSelection && hasContent && !tooLong;
  const canSchedule = canSaveDraft && allFit && !item?.blockedReason;
  const canPostNow =
    !busy &&
    selected.length > 0 &&
    hasContent &&
    !tooLong &&
    allFit &&
    !item?.blockedReason &&
    (!hasOAuthSelection || (caption.trim().length > 0 && media.length === 0));

  function addHashtag() {
    const tag = hashtagInput.trim().replace(/^#+/, "");
    if (tag && !hashtags.includes(`#${tag}`)) setHashtags((prev) => [...prev, `#${tag}`]);
    setHashtagInput("");
  }

  function pickFile(picker: (typeof PICKERS)[number]) {
    pickKind.current = picker;
    const input = fileRef.current;
    if (!input) return;
    input.accept = UPLOAD_RULES[picker.upload].types.join(",");
    input.click();
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const picker = pickKind.current;
    const room = MAX_FILES - uploads.length;
    if (files.length > room) notify(`Attach at most ${MAX_FILES} files.`, "error");
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, room)) {
        const assetId = await uploadFile(file, picker.upload, brandId);
        setUploads((prev) => [...prev, { assetId, name: file.name, kind: picker.kind, previewUrl: URL.createObjectURL(file) }]);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Upload failed.", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /** Create the posts, one per channel. "Post now" saves drafts first for legacy accounts, or invokes publish-post for OAuth connections. */
  function publish(mode: "draft" | "schedule" | "now") {
    startTransition(async () => {
      let total = 0;
      const failures: string[] = [];

      if (selectedAccounts.length > 0) {
        const res = await savePostsAction({
          brandId,
          accountIds: selectedAccounts.map((a) => a.id),
          ...(item ? { contentItemId: item.id } : { caption: typedText, media: uploads.map((u) => ({ asset_id: u.assetId })) }),
          mode: mode === "schedule" ? "schedule" : "draft",
          ...(mode === "schedule" ? { scheduledFor: new Date(when).toISOString() } : {}),
        });
        if (!res.ok) return notify(res.error.message, "error");

        if (mode !== "now") {
          const n = res.data.postIds.length;
          return setDone({
            title: mode === "schedule" ? "Scheduled" : "Saved as draft",
            detail:
              mode === "schedule"
                ? `${n} ${n === 1 ? "post" : "posts"} will go out on ${new Date(when).toLocaleString()}.`
                : `${n} ${n === 1 ? "draft is" : "drafts are"} waiting in Publishing.`,
            href: "/publishing",
            linkLabel: "Go to Publishing",
          });
        }

        total += res.data.postIds.length;
        for (const id of res.data.postIds) {
          const sent = await postNowAction({ id });
          if (!sent.ok) failures.push(sent.error.message);
        }
      }

      if (mode === "now" && selectedConnections.length > 0) {
        const supabase = createClient();
        for (const conn of selectedConnections) {
          total += 1;
          const { data, error } = await supabase.functions.invoke<{ ok?: boolean; error?: string }>(
            "publish-post",
            { body: { connectionId: conn.id, text: caption.trim() } },
          );
          if (error || !data?.ok) {
            failures.push(data?.error || error?.message || `Failed to publish to ${conn.displayName}.`);
          }
        }
      }

      setDone(
        failures.length === 0
          ? { title: "Sending now", detail: `${total} ${total === 1 ? "post is" : "posts are"} on the way. Publishing shows the result.`, href: "/publishing", linkLabel: "Go to Publishing" }
          : {
              title: failures.length === total ? "Not sent" : "Some posts were not sent",
              detail: `${failures.length} of ${total} could not be sent: ${[...new Set(failures)].join(" ")}`,
              href: "/publishing",
              linkLabel: "Go to Publishing",
            },
      );
    });
  }

  function sendToReview(next: "save" | "review" | "approve") {
    startTransition(async () => {
      const res = await createManualContentAction({ brandId, body: text, hashtags, assetIds: uploads.map((u) => u.assetId), next });
      if (!res.ok) return notify(res.error.message, "error");
      const { itemId, problem } = res.data;
      if (problem) {
        return setDone({ title: "Saved, but not finished", detail: `The post was saved. ${problem}`, href: `/review?item=${itemId}`, linkLabel: "Open the post" });
      }
      if (next === "approve") {
        return setDone({ title: "Approved", detail: "Your approval is recorded in the post history. Now choose when to publish it.", href: `/publishing/new?item=${itemId}`, linkLabel: "Choose when to publish" });
      }
      setDone(
        next === "review"
          ? { title: "Sent for review", detail: "Once someone approves it, you can schedule it from Publishing.", href: `/review?item=${itemId}`, linkLabel: "Open the review" }
          : { title: "Saved", detail: "It is in Creative Review. Send it for review when you are ready.", href: `/review?item=${itemId}`, linkLabel: "Open the post" },
      );
    });
  }

  if (done) {
    return (
      <div role="status" className="card mx-auto max-w-lg space-y-3 p-8 text-center">
        <CheckCircle2 className="mx-auto h-8 w-8 text-primary" />
        <h2 className="text-lg font-bold text-foreground">{done.title}</h2>
        <p className="text-sm text-muted-foreground">{done.detail}</p>
        <Link href={done.href} className="btn-primary inline-flex min-h-[40px] items-center rounded-xl px-5 text-sm">
          {done.linkLabel}
        </Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-8 pb-16 lg:grid-cols-[1.2fr_1fr]">
      <div className="space-y-6">
        {/* Channels */}
        <fieldset className="card space-y-3 border border-border/60 p-5">
          <legend className="sr-only">Channels</legend>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">Channels</h2>
            <Link href="/settings/channels" className="text-[11px] font-medium text-primary hover:underline">
              Manage channels
            </Link>
          </div>
          {channels.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/80 p-4 text-center text-xs text-muted-foreground">
              No channels connected for this brand.{" "}
              <Link href="/settings/channels" className="font-semibold text-primary hover:underline">
                Connect a channel
              </Link>
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
              {channels.map((account) => {
                const isSelected = selectedIds.includes(account.id);
                return (
                  <button
                    key={`${account.kind}-${account.id}`}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={!account.usable}
                    onClick={() => setSelectedIds((prev) => (prev.includes(account.id) ? prev.filter((id) => id !== account.id) : [...prev, account.id]))}
                    className={`flex items-center justify-between gap-2.5 rounded-2xl border p-3.5 text-left transition-colors disabled:opacity-50 ${
                      isSelected ? "border-primary/60 bg-primary/10 ring-1 ring-primary/30" : "border-border/70 bg-panel/50 hover:border-border hover:bg-panel"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <PlatformBadge platform={account.platform} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-bold text-foreground">{account.displayName}</span>
                        {account.statusHint && <span className="block text-[10px] text-muted-foreground">{account.statusHint}</span>}
                      </span>
                    </span>
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${isSelected ? "border-primary bg-primary text-ctaText" : "border-border"}`}>
                      {isSelected && <CheckCircle2 className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>

        {/* Content */}
        <div className="card space-y-3 border border-border/60 p-5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">Post</h2>
          {item ? (
            <>
              <p className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border/60 bg-panel p-3.5 text-sm leading-relaxed text-foreground">
                {item.caption || "No text. This post is only its files."}
              </p>
              <p className="text-xs text-muted-foreground">
                This is exactly what will be posted{item.media.length > 0 ? `, with ${item.media.length} ${item.media.length === 1 ? "file" : "files"}` : ""}. To change it,{" "}
                <Link href={`/review?item=${item.id}`} className="font-semibold text-primary hover:underline">
                  open it in Creative Review
                </Link>
                {approvalRequired ? "; a changed post needs approval again." : "."}
              </p>
            </>
          ) : (
            <>
              <label htmlFor="composer-caption" className="sr-only">
                Post text
              </label>
              <textarea
                id="composer-caption"
                rows={6}
                maxLength={MAX_TEXT}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write your post…"
                className="w-full resize-y rounded-xl border border-border bg-panel p-3.5 text-sm leading-relaxed text-foreground placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <div className="space-y-2 border-t border-border/40 pt-2">
                <label htmlFor="composer-hashtag" className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                  <Hash className="h-3.5 w-3.5 text-primary" />
                  Hashtags
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {hashtags.map((tag) => (
                    <span key={tag} className="inline-flex items-center gap-1 rounded-lg border border-primary/20 bg-primary/10 px-2.5 py-1 text-xs text-primary">
                      {tag}
                      <button type="button" aria-label={`Remove ${tag}`} onClick={() => setHashtags((prev) => prev.filter((t) => t !== tag))} className="hover:text-foreground">
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  <input
                    id="composer-hashtag"
                    type="text"
                    maxLength={99}
                    value={hashtagInput}
                    onChange={(e) => setHashtagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " " || e.key === ",") {
                        e.preventDefault();
                        addHashtag();
                      }
                    }}
                    onBlur={addHashtag}
                    placeholder="Type a tag, press Enter"
                    className="min-w-[160px] rounded-lg border border-border bg-panel px-2.5 py-1 text-xs text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-primary/40"
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-border/40 pt-2">
                <div className="flex flex-wrap gap-2">
                  {PICKERS.map((picker) => (
                    <button
                      key={picker.kind}
                      type="button"
                      disabled={busy || uploads.length >= MAX_FILES}
                      onClick={() => pickFile(picker)}
                      className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border px-3 text-xs disabled:opacity-50"
                    >
                      <picker.Icon className="h-3.5 w-3.5 text-primary" />
                      {picker.label}
                    </button>
                  ))}
                  <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => void handleFiles(e.target.files)} />
                </div>
                {uploading && <p className="text-xs text-muted-foreground">Uploading…</p>}
                {uploads.length > 0 && (
                  <ul className="space-y-1.5">
                    {uploads.map((u) => (
                      <li key={u.assetId} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-panel p-2 text-xs">
                        <span className="flex min-w-0 items-center gap-2">
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="truncate font-medium text-foreground">{u.name}</span>
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${u.name}`}
                          onClick={() => setUploads((prev) => prev.filter((x) => x.assetId !== u.assetId))}
                          className="p-1 text-muted-foreground hover:text-destructive"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          {checks.length > 0 && (
            <div className="space-y-2 rounded-xl border border-glass-border bg-fill-quaternary p-3">
              <ul className="flex flex-wrap gap-2">
                {checks.map((c) => (
                  <li key={c.account.id} className="flex items-center justify-between gap-1.5 rounded-lg border border-border/60 bg-panel p-2 text-[11px] text-foreground">
                    <span className="whitespace-nowrap">{PLATFORM_LIMITS[c.account.platform as PlatformKey]?.label ?? c.account.platform}</span>
                    <span className={`shrink-0 font-mono ${caption.length > c.max ? "font-bold text-destructive" : ""}`}>
                      {caption.length} / {c.max.toLocaleString("en")}
                    </span>
                  </li>
                ))}
              </ul>
              {hasContent &&
                checks.map((c) =>
                  c.check.ok ? null : (
                    <p key={c.account.id} className="flex items-center gap-1.5 text-[11px] text-destructive">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {c.check.message}
                    </p>
                  ),
                )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="card space-y-4 border border-border/60 p-5">
          {reviewFirst ? (
            <>
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">Approval first</h2>
              <p className="text-xs text-muted-foreground">
                {canSelfApprove
                  ? "On your plan a post is approved before it is published. Nobody else can approve in this workspace, so you may approve your own; the history will say so."
                  : "On your plan a post is approved by someone else before it is published. After approval you choose the channels and time."}
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button type="button" variant="ghost" disabled={busy || !hasContent} onClick={() => sendToReview("save")} className="min-h-[40px] rounded-xl border border-border px-5 text-xs">
                  Save for later
                </Button>
                {canSelfApprove ? (
                  <Button type="button" loading={isPending} disabled={uploading || !hasContent} onClick={() => sendToReview("approve")} className="min-h-[40px] rounded-xl px-5 text-xs sm:flex-1">
                    Approve and continue
                  </Button>
                ) : (
                  <Button type="button" loading={isPending} disabled={uploading || !hasContent || !canSubmitForReview} onClick={() => sendToReview("review")} className="min-h-[40px] rounded-xl px-5 text-xs sm:flex-1">
                    <Send className="mr-1.5 inline h-3.5 w-3.5" />
                    Send for review
                  </Button>
                )}
              </div>
              {!canSelfApprove && !canSubmitForReview && (
                <p className="text-xs text-muted-foreground">You cannot send posts for review. Save it, and ask a teammate with review access to send it.</p>
              )}
            </>
          ) : (
            <>
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">When</h2>
              {item?.blockedReason && (
                <p role="note" className="flex items-start gap-1.5 rounded-xl border border-border/60 bg-fill-tertiary/50 p-3 text-xs text-muted-foreground">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    {item.blockedReason}{" "}
                    <Link href={`/review?item=${item.id}`} className="font-semibold text-primary hover:underline">
                      Open the post
                    </Link>
                  </span>
                </p>
              )}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <label htmlFor="composer-when" className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    Date and time
                  </label>
                  <span className="flex items-center gap-1 font-mono text-[11px]">
                    <Globe className="h-3 w-3" />
                    {timeZone}
                  </span>
                </div>
                <input
                  id="composer-when"
                  type="datetime-local"
                  min={minTime}
                  value={when}
                  onChange={(e) => setWhen(e.target.value)}
                  className={`w-full rounded-xl border bg-panel px-3.5 py-2.5 font-mono text-xs text-foreground focus:outline-none focus:ring-2 ${
                    tooSoon ? "border-destructive focus:ring-destructive/40" : "border-border focus:ring-primary/40"
                  }`}
                />
                {tooSoon && <p className="text-[11px] text-destructive">Choose a time at least 5 minutes from now.</p>}
              </div>
              {hasOAuthSelection && (
                <p className="text-[11px] text-muted-foreground">
                  OAuth-connected channels currently support <strong>Post now</strong> for text posts (drafts and scheduling are not enabled for them yet).
                </p>
              )}
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button type="button" variant="ghost" disabled={!canSaveDraft} onClick={() => publish("draft")} className="min-h-[40px] rounded-xl border border-border px-5 text-xs disabled:opacity-50">
                  Save draft
                </Button>
                <Button type="button" variant="ghost" disabled={!canPostNow} onClick={() => publish("now")} className="min-h-[40px] rounded-xl border border-border px-5 text-xs disabled:opacity-50">
                  Post now
                </Button>
                <Button type="button" loading={isPending} disabled={!canSchedule || !when || tooSoon} onClick={() => publish("schedule")} className="min-h-[40px] rounded-xl px-5 text-xs disabled:opacity-50 sm:flex-1">
                  Schedule
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Preview */}
      <div className="space-y-4">
        <h2 className="text-sm font-bold text-foreground">Preview</h2>
        {selected.length === 0 ? (
          <p className="card border-dashed border-border/80 p-8 text-center text-xs text-muted-foreground">Select a channel to preview your post.</p>
        ) : (
          selected.map((account) => (
            <div key={`${account.kind}-${account.id}`} className="card space-y-3 border border-border/70 p-5">
              <div className="flex items-center gap-2.5 border-b border-border/40 pb-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary">{brandName.slice(0, 2).toUpperCase()}</span>
                <span className="text-xs font-bold text-foreground">{account.displayName}</span>
                <PlatformBadge platform={account.platform} size="sm" />
              </div>
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">{caption || <span className="italic text-muted-foreground/60">Your text appears here.</span>}</p>
              {media[0] && (
                <div className="relative overflow-hidden rounded-xl border border-border/60 bg-panel">
                  {media[0].kind === "image" && media[0].url ? (
                    <img src={media[0].url} alt="First attached file" className="max-h-80 w-full object-cover" />
                  ) : media[0].kind === "video" && media[0].url ? (
                    <video src={media[0].url} controls className="max-h-80 w-full" />
                  ) : (
                    <p className="p-6 text-center text-xs text-muted-foreground">{media[0].kind === "pdf" ? "PDF document" : "Preview unavailable"}</p>
                  )}
                  {media.length > 1 && <span className="absolute bottom-2 right-2 rounded-full bg-background/85 px-2.5 py-1 text-[11px] font-semibold text-foreground">+{media.length - 1} more</span>}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
