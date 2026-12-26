"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Plus, X, Zap } from "lucide-react";
import { DM_MAX_LENGTH, composeDm, matchKeyword } from "@growth-os/shared";
import type { Brand } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { useCan } from "@/components/Permissions";
import { saveAutomationAction, toggleAutomationAction, trackPostAction } from "@/app/(app)/automations/actions";

export interface AutomationPost {
  id: string;
  label: string;
}

export interface AutomationAccount {
  id: string;
  name: string;
}

export interface AutomationRuleItem {
  id: string;
  /** null when the post was added by its link instead of being published from here. */
  postId: string | null;
  postUrl: string | null;
  postLabel: string;
  keywords: string[];
  closeMatches: boolean;
  message: string;
  linkUrl: string | null;
  publicReply: string | null;
  enabled: boolean;
  pausedReason: string | null;
  syncError: string | null;
}

interface AutomationsViewProps {
  brands: Brand[];
  brandId: string | null;
  noAccess: boolean;
  posts: AutomationPost[];
  rules: AutomationRuleItem[];
  needsReconnect: boolean;
  /** Channels connected through the pretend provider: no real message is sent. */
  testData: boolean;
  /** Instagram accounts a pasted post link can belong to. */
  linkAccounts: AutomationAccount[];
  startFromLink: boolean;
}

const INPUT_CLASS =
  "input w-full";
const MAX_KEYWORDS = 20;

/** What the post list calls a rule: the post's id, or the rule's own for a pasted link. */
const keyOf = (rule: AutomationRuleItem) => rule.postId ?? `rule:${rule.id}`;

/** Add what was typed (commas separate) without repeating a word. */
function withKeywords(current: string[], typed: string): string[] {
  const next = [...current];
  for (const part of typed.split(",")) {
    const word = part.trim();
    if (word && !next.some((k) => k.toLowerCase() === word.toLowerCase())) next.push(word);
  }
  return next;
}

export function AutomationsView({ brands, brandId, noAccess, posts, rules, needsReconnect, testData, linkAccounts, startFromLink }: AutomationsViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const edit = useCan("leads", "edit");
  const [isPending, startTransition] = useTransition();

  const [postId, setPostId] = useState("");
  const [keywordDraft, setKeywordDraft] = useState("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [closeMatches, setCloseMatches] = useState(true);
  const [message, setMessage] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [publicReply, setPublicReply] = useState("");
  const [sample, setSample] = useState("");
  const [byLink, setByLink] = useState(startFromLink);
  const [postUrl, setPostUrl] = useState("");
  const [accountId, setAccountId] = useState(linkAccounts[0]?.id ?? "");

  if (noAccess) {
    return (
      <EmptyState
        icon={<Zap className="h-5 w-5" />}
        title="You do not have access to automations"
        hint="An admin can grant access to leads in Team & access."
      />
    );
  }
  if (brands.length === 0 || !brandId) {
    return (
      <EmptyState
        icon={<Zap className="h-5 w-5" />}
        title="Create a brand first"
        hint="Comment automations belong to a brand and its connected channels."
      />
    );
  }

  const editing = byLink ? undefined : rules.find((r) => keyOf(r) === postId);
  // posts that already have a rule stay selectable even when they are older than the recent list
  const choices = [
    ...posts,
    ...rules.filter((r) => !posts.some((p) => p.id === r.postId)).map((r) => ({ id: keyOf(r), label: r.postLabel })),
  ];
  const allKeywords = withKeywords(keywords, keywordDraft);
  const composed = composeDm(message, linkUrl.trim() || null);
  const tooLong = composed.length > DM_MAX_LENGTH;
  const matched = sample.trim() ? matchKeyword(sample, allKeywords, closeMatches) : null;

  function choosePost(id: string) {
    const rule = rules.find((r) => keyOf(r) === id);
    setByLink(false);
    setPostId(id);
    setKeywordDraft("");
    setKeywords(rule?.keywords ?? []);
    setCloseMatches(rule?.closeMatches ?? true);
    setMessage(rule?.message ?? "");
    setLinkUrl(rule?.linkUrl ?? "");
    setPublicReply(rule?.publicReply ?? "");
  }

  function chooseBrand(id: string) {
    // The same switch as the one in the sidebar, so the whole app stays on one brand.
    document.cookie = `active_brand_id=${id}; path=/; max-age=31536000; SameSite=Lax`;
    window.location.reload();
  }

  function addKeyword() {
    setKeywords(allKeywords);
    setKeywordDraft("");
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (byLink && !postUrl.trim()) return notify("Paste the link of the post first.", "error");
    if (byLink && !accountId) return notify("Connect an Instagram account first, in Channels.", "error");
    if (!byLink && !postId) return notify("Pick a published post first.", "error");
    if (allKeywords.length === 0) return notify("Add at least one trigger keyword.", "error");
    if (allKeywords.length > MAX_KEYWORDS) return notify(`Use at most ${MAX_KEYWORDS} keywords.`, "error");
    if (!message.trim()) return notify("Enter the message to send.", "error");
    if (tooLong) return notify(`The message and link together can be at most ${DM_MAX_LENGTH} characters.`, "error");
    addKeyword();

    const values = {
      keywords: allKeywords,
      closeMatches,
      message: message.trim(),
      linkUrl: linkUrl.trim() || null,
      publicReply: publicReply.trim() || null,
    };
    startTransition(async () => {
      if (byLink) {
        const res = await trackPostAction({ accountId, postUrl: postUrl.trim(), ...values });
        if (!res.ok) return notify(res.error.message, "error");
        notify("Post found. The automation is saved and switched on.", "success");
        setPostUrl("");
      } else {
        const automationId = postId.startsWith("rule:") ? postId.slice(5) : null;
        const res = await saveAutomationAction({ postId: automationId ? null : postId, automationId, ...values });
        if (!res.ok) return notify(res.error.message, "error");
        notify(res.data.created ? "Automation saved and switched on." : "Automation updated.", "success");
      }
      router.refresh();
    });
  }

  function handleToggle(rule: AutomationRuleItem) {
    startTransition(async () => {
      const res = await toggleAutomationAction({ automationId: rule.id, enabled: !rule.enabled });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify(rule.enabled ? "Automation switched off." : "Automation switched on.", "success");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full space-y-1 sm:max-w-xs">
          <label htmlFor="auto-brand" className="text-xs font-semibold text-foreground">
            Brand
          </label>
          <select id="auto-brand" value={brandId} onChange={(e) => chooseBrand(e.target.value)} className={INPUT_CLASS}>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <Link
          href="/leads"
          className="panel inline-flex min-h-[40px] items-center gap-1.5 !px-4 !py-2 text-xs font-semibold text-foreground hover:bg-fill-secondary"
        >
          View captured leads &rarr;
        </Link>
      </div>

      {testData && (
        <p className="panel !px-4 !py-3 text-xs text-muted-foreground">
          This is a test channel: comments are made up and no real message is sent to anyone.
        </p>
      )}

      {needsReconnect && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 panel !bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            <span>Instagram needs reconnecting before comment automations can run.</span>
          </div>
          <Link href="/settings/channels" className="font-semibold underline">
            Reconnect channel
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Builder */}
        <Card className="space-y-4 p-5 lg:col-span-6">
          <div>
            <h2 className="text-base font-semibold text-foreground">{editing ? "Edit comment automation" : "New comment automation"}</h2>
            <p className="text-xs text-muted-foreground">
              One automation per post. Each matching comment gets one message, within 7 days of the comment.
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Which post">
                {[
                  { link: false, text: "Published here" },
                  { link: true, text: "Already on Instagram" },
                ].map((o) => (
                  <button
                    key={o.text}
                    type="button"
                    aria-pressed={byLink === o.link}
                    onClick={() => setByLink(o.link)}
                    className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold ${
                      byLink === o.link ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "panel !px-3 !py-1 text-muted-foreground"
                    }`}
                  >
                    {o.text}
                  </button>
                ))}
              </div>

              {byLink ? (
                <div className="space-y-2">
                  {linkAccounts.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Connect an Instagram account in <Link href="/settings/channels" className="font-semibold text-primary underline">Channels</Link> first.
                    </p>
                  ) : (
                    <>
                      {linkAccounts.length > 1 && (
                        <select aria-label="Instagram account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={INPUT_CLASS}>
                          {linkAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        id="auto-url"
                        type="url"
                        aria-label="Link of the post or reel"
                        maxLength={500}
                        value={postUrl}
                        onChange={(e) => setPostUrl(e.target.value)}
                        placeholder="https://www.instagram.com/reel/…"
                        className={INPUT_CLASS}
                      />
                      <p className="text-[11px] text-muted-foreground">Copy the link from the post. It must be a post of the connected account.</p>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <label htmlFor="auto-post" className="block text-xs font-semibold text-foreground">
                    Instagram post
                  </label>
                  <select id="auto-post" value={postId} onChange={(e) => choosePost(e.target.value)} className={INPUT_CLASS}>
                    <option value="">{choices.length === 0 ? "No published Instagram posts yet" : "Choose a post…"}</option>
                    {choices.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label.slice(0, 60)}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-kw" className="text-xs font-semibold text-foreground">
                Trigger keywords
              </label>
              <div className="flex gap-2">
                <input
                  id="auto-kw"
                  type="text"
                  value={keywordDraft}
                  maxLength={50}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addKeyword();
                    }
                  }}
                  placeholder="e.g. guide, link, pricing"
                  className={INPUT_CLASS}
                />
                <Button type="button" variant="ghost" onClick={addKeyword} aria-label="Add keyword" className="min-h-[40px]">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {keywords.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 panel !rounded-full !p-0 px-2.5 py-1 text-xs text-foreground"
                    >
                      {kw}
                      <button type="button" onClick={() => setKeywords((p) => p.filter((k) => k !== kw))} aria-label={`Remove ${kw}`}>
                        <X className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={closeMatches} onChange={(e) => setCloseMatches(e.target.checked)} className="h-4 w-4 accent-primary" />
                Close matches count (one typo or a plural, in words of 4 letters or more)
              </label>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-test" className="text-xs font-semibold text-foreground">
                Try a comment
              </label>
              <input
                id="auto-test"
                type="text"
                value={sample}
                onChange={(e) => setSample(e.target.value)}
                placeholder="Type a comment to see if it would trigger"
                className={INPUT_CLASS}
              />
              <p role="status" className="text-xs text-muted-foreground">
                {sample.trim() ? (matched ? `Yes, this would send the message (keyword “${matched}”).` : "No, this would not send anything.") : ""}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-dm" className="text-xs font-semibold text-foreground">
                Private message <span className="text-destructive">*</span>
              </label>
              <textarea
                id="auto-dm"
                rows={3}
                maxLength={900}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Hey! Here is the link you asked for…"
                className="input w-full"
              />
              <p className={`text-[11px] ${tooLong ? "text-destructive" : "text-muted-foreground"}`}>
                {composed.length} of {DM_MAX_LENGTH} characters, link included
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-link" className="text-xs font-semibold text-foreground">
                Link (optional, https)
              </label>
              <input
                id="auto-link"
                type="url"
                maxLength={500}
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://example.com/resource"
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-reply" className="text-xs font-semibold text-foreground">
                Public reply to the comment (optional)
              </label>
              <input
                id="auto-reply"
                type="text"
                maxLength={300}
                value={publicReply}
                onChange={(e) => setPublicReply(e.target.value)}
                placeholder="e.g. Sent you a message!"
                className={INPUT_CLASS}
              />
            </div>

            <p className="panel !px-3 !py-2 text-xs text-muted-foreground">
              Asking people to follow first (follow gate) is not available yet.
            </p>

            <Button type="submit" loading={isPending} disabled={!edit.allowed} title={edit.reason ?? undefined} className="min-h-[40px] w-full">
              {editing ? "Save changes" : "Save automation"}
            </Button>
            {!edit.allowed && <p className="text-xs text-muted-foreground">{edit.reason}</p>}
          </form>
        </Card>

        {/* Rules list */}
        <Card className="space-y-4 p-5 lg:col-span-6">
          <h2 className="text-base font-semibold text-foreground">
            Automations ({rules.filter((r) => r.enabled).length} on, {rules.length} total)
          </h2>

          {rules.length === 0 ? (
            <EmptyState
              icon={<Zap className="h-5 w-5" />}
              title="No comment automations yet"
              hint="Create one to message people who comment a keyword on your post."
            />
          ) : (
            <div className="space-y-2.5">
              {rules.map((r) => (
                <div key={r.id} className="panel flex items-start justify-between gap-3 !p-4 text-xs">
                  <div className="min-w-0 space-y-1.5">
                    <p className="truncate text-sm font-semibold text-foreground">{r.postLabel}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {r.keywords.map((kw) => (
                        <Badge key={kw} tone="grey">
                          {kw}
                        </Badge>
                      ))}
                      {r.closeMatches && <Badge tone="blue">Close matches</Badge>}
                    </div>
                    <p className="line-clamp-2 text-muted-foreground">{r.message}</p>
                    {r.pausedReason && <p className="text-destructive">Paused: {r.pausedReason}</p>}
                    {r.syncError && <p className="text-destructive">Last sync failed: {r.syncError}</p>}
                    <button type="button" onClick={() => choosePost(keyOf(r))} className="font-semibold text-primary underline">
                      Edit
                    </button>
                    {r.postUrl && (
                      <a href={r.postUrl} target="_blank" rel="noreferrer" className="ml-3 text-muted-foreground underline">
                        Open the post
                      </a>
                    )}
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.enabled}
                    aria-label={`Automation for ${r.postLabel}`}
                    disabled={isPending || !edit.allowed}
                    title={edit.reason ?? undefined}
                    onClick={() => handleToggle(r)}
                    className={`min-h-[36px] flex-shrink-0 rounded-lg px-3 py-1 font-semibold disabled:opacity-50 ${
                      r.enabled ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "panel !px-3 !py-1 text-muted-foreground"
                    }`}
                  >
                    {r.enabled ? "On" : "Off"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
