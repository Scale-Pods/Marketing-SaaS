"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, Plus, X, Zap } from "lucide-react";
import type { Brand, ScheduledPost } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { saveAutomation, toggleAutomation } from "./pending-actions";

export interface AutomationRuleItem {
  id: string;
  brandId: string;
  postTitle: string;
  keywords: string[];
  closeMatches: boolean;
  dmMessage: string;
  followGate: boolean;
  publicReply?: string;
  enabled: boolean;
}

interface AutomationsViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  publishedPosts: ScheduledPost[];
  rules?: AutomationRuleItem[];
  reconnectBrandIds?: string[];
}

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function AutomationsView({
  brands,
  defaultBrandId,
  publishedPosts,
  rules = [],
  reconnectBrandIds = [],
}: AutomationsViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [postId, setPostId] = useState("");
  const [keywordDraft, setKeywordDraft] = useState("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [closeMatches, setCloseMatches] = useState(true);
  const [dmMessage, setDmMessage] = useState("");
  const [linkOrFile, setLinkOrFile] = useState("");
  const [followGate, setFollowGate] = useState(false);
  const [publicReply, setPublicReply] = useState("");

  const brandPosts = useMemo(
    () => publishedPosts.filter((p) => p.brand_id === selectedBrandId),
    [publishedPosts, selectedBrandId],
  );
  const brandRules = useMemo(
    () => rules.filter((r) => r.brandId === selectedBrandId),
    [rules, selectedBrandId],
  );
  const needsReconnect = reconnectBrandIds.includes(selectedBrandId);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Zap className="h-5 w-5" />}
        title="Create a brand first"
        hint="Comment automations belong to a brand and its connected channels."
      />
    );
  }

  function addKeyword() {
    const trimmed = keywordDraft.trim();
    if (!trimmed || keywords.includes(trimmed)) {
      setKeywordDraft("");
      return;
    }
    setKeywords((prev) => [...prev, trimmed]);
    setKeywordDraft("");
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!postId) {
      notify("Pick a published post first.", "error");
      return;
    }
    if (keywords.length === 0) {
      notify("Add at least one trigger keyword.", "error");
      return;
    }
    if (!dmMessage.trim()) {
      notify("Enter the DM message to send.", "error");
      return;
    }

    startTransition(async () => {
      const res = await saveAutomation({
        brandId: selectedBrandId,
        postId,
        keywords,
        closeMatches,
        dmMessage: dmMessage.trim(),
        linkOrFile: linkOrFile.trim() || undefined,
        followGate,
        publicReply: publicReply.trim() || undefined,
      });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Automation saved", "success");
    });
  }

  function handleToggle(rule: AutomationRuleItem) {
    startTransition(async () => {
      const res = await toggleAutomation(rule.id, !rule.enabled);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Automation updated", "success");
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {brands.length > 1 && (
          <div className="w-full space-y-1 sm:max-w-xs">
            <label htmlFor="auto-brand" className="text-xs font-semibold text-foreground">
              Brand
            </label>
            <select
              id="auto-brand"
              value={selectedBrandId}
              onChange={(e) => {
                setSelectedBrandId(e.target.value);
                setPostId("");
              }}
              className={INPUT_CLASS}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <Link
          href="/leads"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-glass-border bg-panel/60 px-4 py-2 text-xs font-semibold text-foreground hover:bg-panel"
        >
          View captured leads &rarr;
        </Link>
      </div>

      {needsReconnect && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            <span>This channel needs reconnecting before comment automations can run.</span>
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
            <h2 className="text-base font-bold text-foreground">
              New comment automation
            </h2>
            <p className="text-xs text-muted-foreground">
              Reply automatically with a DM when someone comments a matching keyword.
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="auto-post" className="text-xs font-semibold text-foreground">
                Published post
              </label>
              <select
                id="auto-post"
                value={postId}
                onChange={(e) => setPostId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">
                  {brandPosts.length === 0
                    ? "No published posts yet"
                    : "Choose a published post…"}
                </option>
                {brandPosts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.caption.slice(0, 60) || p.id}
                  </option>
                ))}
              </select>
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
                <Button type="button" variant="ghost" onClick={addKeyword} className="min-h-[40px]">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {keywords.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 rounded-full border border-glass-border bg-fill-tertiary px-2.5 py-1 text-xs text-foreground"
                    >
                      {kw}
                      <button
                        type="button"
                        onClick={() => setKeywords((p) => p.filter((k) => k !== kw))}
                        aria-label={`Remove ${kw}`}
                      >
                        <X className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={closeMatches}
                  onChange={(e) => setCloseMatches(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Close matches count (e.g. typos and plurals)
              </label>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-dm" className="text-xs font-semibold text-foreground">
                DM message <span className="text-destructive">*</span>
              </label>
              <textarea
                id="auto-dm"
                rows={3}
                value={dmMessage}
                onChange={(e) => setDmMessage(e.target.value)}
                placeholder="Hey! Here is the link you asked for…"
                className="w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auto-link" className="text-xs font-semibold text-foreground">
                Link or file URL (optional)
              </label>
              <input
                id="auto-link"
                type="url"
                value={linkOrFile}
                onChange={(e) => setLinkOrFile(e.target.value)}
                placeholder="https://example.com/resource"
                className={INPUT_CLASS}
              />
            </div>

            <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-xl border border-glass-border bg-panel/50 px-3 py-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={followGate}
                onChange={(e) => setFollowGate(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Follow gate: ask them to follow first before sending the DM</span>
            </label>

            <div className="space-y-1.5">
              <label htmlFor="auto-reply" className="text-xs font-semibold text-foreground">
                Public reply to comment (optional)
              </label>
              <input
                id="auto-reply"
                type="text"
                value={publicReply}
                onChange={(e) => setPublicReply(e.target.value)}
                placeholder="e.g. Sent you a DM!"
                className={INPUT_CLASS}
              />
            </div>

            <Button type="submit" loading={isPending} className="min-h-[40px] w-full">
              Save automation
            </Button>
          </form>
        </Card>

        {/* Rules list */}
        <Card className="space-y-4 p-5 lg:col-span-6">
          <h2 className="text-base font-bold text-foreground">
            Active rules ({brandRules.length})
          </h2>

          {brandRules.length === 0 ? (
            <EmptyState
              icon={<Zap className="h-5 w-5" />}
              title="No comment automations yet"
              hint="Create a rule on the left to automatically DM people who comment on your posts."
            />
          ) : (
            <div className="space-y-2.5">
              {brandRules.map((r) => (
                <div
                  key={r.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-glass-border bg-panel/50 p-4 text-xs"
                >
                  <div className="min-w-0 space-y-1.5">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {r.postTitle}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {r.keywords.map((kw) => (
                        <Badge key={kw} tone="grey">
                          {kw}
                        </Badge>
                      ))}
                      {r.closeMatches && (
                        <Badge tone="blue">Close matches</Badge>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.enabled}
                    disabled={isPending}
                    onClick={() => handleToggle(r)}
                    className={`min-h-[36px] rounded-lg border px-3 py-1 font-semibold ${
                      r.enabled
                        ? "border-primary/40 bg-primary/15 text-primary"
                        : "border-glass-border bg-background/60 text-muted-foreground"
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
