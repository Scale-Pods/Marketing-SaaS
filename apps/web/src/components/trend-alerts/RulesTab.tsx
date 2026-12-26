"use client";

import { useState, useTransition } from "react";
import { AlertCircle, Bell, Pencil, Plus, Trash2 } from "lucide-react";
import type { TrendRule } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { createRuleAction, deleteRuleAction, updateRuleAction } from "@/app/(app)/trend-alerts/actions";
import { Chip } from "./Chip";

const CHANNEL_LABEL: Record<TrendRule["channel"], string> = { in_app: "In the app and email", slack: "Slack", webhook: "Webhook" };
const DIGEST_LABEL: Record<TrendRule["digest"], string> = { immediate: "Straight away", daily: "Daily digest", weekly: "Weekly digest" };
const SENTIMENTS = ["positive", "negative", "neutral", "mixed"] as const;
type Sentiment = (typeof SENTIMENTS)[number];

interface Draft {
  id: string | null;
  name: string;
  allWatches: boolean;
  channel: TrendRule["channel"];
  target: string;
  minRelevance: number;
  minImportance: TrendRule["min_importance"];
  digest: TrendRule["digest"];
  sentiments: Sentiment[];
}

const blank: Draft = { id: null, name: "", allWatches: false, channel: "in_app", target: "", minRelevance: 70, minImportance: "medium", digest: "immediate", sentiments: [] };

/** Which stories notify people, and how. Every relevant story stays in the feed; rules only control notifications. */
export function RulesTab({ watchId, rules, onChanged }: { watchId: string; rules: TrendRule[]; onChanged: () => void }) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<TrendRule | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const edit = (r: TrendRule) =>
    setDraft({ id: r.id, name: r.name, allWatches: r.watch_id === null, channel: r.channel, target: r.target ?? "", minRelevance: r.min_relevance, minImportance: r.min_importance, digest: r.digest, sentiments: r.sentiments as Sentiment[] });
  const open = (d: Draft) => {
    setError(null);
    setDraft(d);
  };

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setError(null);
    if (!draft.name.trim()) {
      setError("Give this rule a name.");
      return;
    }
    const fields = {
      name: draft.name.trim(),
      watchId: draft.allWatches ? null : watchId,
      channel: draft.channel,
      target: draft.channel === "in_app" ? undefined : draft.target.trim(),
      minRelevance: draft.minRelevance,
      minImportance: draft.minImportance,
      digest: draft.digest,
      sentiments: draft.sentiments,
    };
    startTransition(async () => {
      const res = draft.id ? await updateRuleAction({ ruleId: draft.id, ...fields }) : await createRuleAction({ ...fields, enabled: true });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      notify("Rule saved", "success");
      setDraft(null);
      onChanged();
    });
  }

  function toggle(r: TrendRule) {
    startTransition(async () => {
      const res = await updateRuleAction({ ruleId: r.id, enabled: !r.enabled });
      if (!res.ok) notify(res.error.message, "error");
      else onChanged();
    });
  }

  function remove() {
    if (!deleting) return;
    startTransition(async () => {
      const res = await deleteRuleAction({ ruleId: deleting.id });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Rule deleted", "success");
      setDeleting(null);
      onChanged();
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">Rules decide which stories reach you and how. Every relevant story stays in the feed; rules only control notifications.</p>
        <Button onClick={() => open(blank)} className="min-h-[40px]">
          <Plus className="mr-1.5 h-4 w-4" /> Add rule
        </Button>
      </div>

      {rules.length === 0 ? (
        <EmptyState icon={<Bell className="h-5 w-5" />} title="No alert rules" hint="Without a rule, stories still appear in the feed but nobody is notified." />
      ) : (
        rules.map((r) => (
          <Card key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{r.name}</span>
                {!r.enabled && <Badge tone="grey">Off</Badge>}
                {r.watch_id === null && <Badge tone="blue">All watch items</Badge>}
              </div>
              <p className="text-sm text-muted-foreground">
                {DIGEST_LABEL[r.digest]} · relevance {r.min_relevance}% or more · {r.min_importance} importance or higher
                {r.sentiments.length > 0 ? ` · ${r.sentiments.join(" or ")} sentiment` : ""}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                Sends to: {CHANNEL_LABEL[r.channel]}
                {r.target ? ` (${r.target.slice(0, 40)}…)` : ""}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" onClick={() => toggle(r)} disabled={isPending}>
                {r.enabled ? "Turn off" : "Turn on"}
              </Button>
              <Button variant="ghost" onClick={() => { setError(null); edit(r); }} aria-label={`Edit rule ${r.name}`}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(r)} aria-label={`Delete rule ${r.name}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </Card>
        ))
      )}

      <Modal open={Boolean(draft)} onClose={() => setDraft(null)} title={draft?.id ? "Edit alert rule" : "New alert rule"} size="lg">
        {draft && (
          <form onSubmit={save} className="space-y-4">
            {error && (
              <div role="alert" className="panel flex items-start gap-2 !bg-destructive/10 p-3 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                Rule name
                <input value={draft.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="Important stories" className="input w-full font-normal" />
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                Applies to
                <select value={draft.allWatches ? "all" : "this"} onChange={(e) => set({ allWatches: e.target.value === "all" })} className="input w-full font-normal">
                  <option value="this">This watch item</option>
                  <option value="all">All watch items</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                Send to
                <select value={draft.channel} onChange={(e) => set({ channel: e.target.value as TrendRule["channel"] })} className="input w-full font-normal">
                  <option value="in_app">In the app and email</option>
                  <option value="slack">Slack (incoming webhook)</option>
                  <option value="webhook">Webhook (your own system)</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                When to send
                <select value={draft.digest} onChange={(e) => set({ digest: e.target.value as TrendRule["digest"] })} className="input w-full font-normal">
                  <option value="immediate">Straight away</option>
                  <option value="daily">Daily digest</option>
                  <option value="weekly">Weekly digest</option>
                </select>
              </label>
              {draft.channel !== "in_app" && (
                <label className="space-y-1.5 text-xs font-semibold text-foreground sm:col-span-2">
                  Public https address
                  <input value={draft.target} type="url" onChange={(e) => set({ target: e.target.value })} placeholder={draft.channel === "slack" ? "https://hooks.slack.com/services/..." : "https://example.com/webhooks/trends"} className="input w-full font-normal" />
                </label>
              )}
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                Minimum relevance
                <select value={draft.minRelevance} onChange={(e) => set({ minRelevance: Number(e.target.value) })} className="input w-full font-normal">
                  {[...new Set([40, 50, 60, 70, 80, 90, draft.minRelevance])].sort((a, b) => a - b).map((v) => (
                    <option key={v} value={v}>
                      {v}%
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-foreground">
                Importance
                <select value={draft.minImportance} onChange={(e) => set({ minImportance: e.target.value as TrendRule["min_importance"] })} className="input w-full font-normal">
                  <option value="low">Low or higher</option>
                  <option value="medium">Medium or higher</option>
                  <option value="high">High only</option>
                </select>
              </label>
            </div>
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-foreground">Sentiment</span>
              <div className="flex flex-wrap gap-2">
                <Chip active={draft.sentiments.length === 0} onClick={() => set({ sentiments: [] })}>
                  Any
                </Chip>
                {SENTIMENTS.map((s) => (
                  <Chip key={s} active={draft.sentiments.includes(s)} onClick={() => set({ sentiments: draft.sentiments.includes(s) ? draft.sentiments.filter((x) => x !== s) : [...draft.sentiments, s] })}>
                    <span className="capitalize">{s}</span>
                  </Chip>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={isPending}>
                Cancel
              </Button>
              <Button type="submit" loading={isPending}>
                Save rule
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete alert rule"
        message={deleting ? `Delete "${deleting.name}"? You will stop receiving alerts from this rule.` : ""}
        confirmLabel="Delete rule"
        destructive
        busy={isPending}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
