"use client";

import { useState, useTransition } from "react";
import { Bell, Globe, MessageSquare, Plus, Trash2, AlertCircle } from "lucide-react";
import type { TrendRule, TrendWatch } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { createRuleAction, deleteRuleAction } from "@/app/trend-alerts/actions";

interface RulesPanelProps {
  rules: TrendRule[];
  watches: TrendWatch[];
  selectedWatchId: string | null;
  onChanged: () => void;
}

const CHANNEL_LABEL: Record<TrendRule["channel"], string> = {
  in_app: "In the app",
  slack: "Slack",
  webhook: "Webhook",
};

const SENTIMENTS = ["positive", "negative", "neutral", "mixed"] as const;

const INPUT_CLASS =
  "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary min-h-[40px]";

export function RulesPanel({
  rules,
  watches,
  selectedWatchId,
  onChanged,
}: RulesPanelProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [modalOpen, setModalOpen] = useState(false);
  const [deletingRule, setDeletingRule] = useState<TrendRule | null>(null);

  const [name, setName] = useState("");
  const [watchScope, setWatchScope] = useState<string>(selectedWatchId ?? "");
  const [channel, setChannel] = useState<TrendRule["channel"]>("in_app");
  const [target, setTarget] = useState("");
  const [minRelevance, setMinRelevance] = useState(70);
  const [minImportance, setMinImportance] = useState<TrendRule["min_importance"]>("medium");
  const [digest, setDigest] = useState<TrendRule["digest"]>("immediate");
  const [sentiments, setSentiments] = useState<Array<(typeof SENTIMENTS)[number]>>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const visibleRules = selectedWatchId
    ? rules.filter((r) => r.watch_id === selectedWatchId || r.watch_id === null)
    : rules;

  const watchNameById = new Map(watches.map((w) => [w.id, w.name]));

  function openNewModal() {
    setFormError(null);
    setName("");
    setWatchScope(selectedWatchId ?? "");
    setChannel("in_app");
    setTarget("");
    setMinRelevance(70);
    setMinImportance("medium");
    setDigest("immediate");
    setSentiments([]);
    setModalOpen(true);
  }

  function toggleSentiment(s: (typeof SENTIMENTS)[number]) {
    setSentiments((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  }

  function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError("Give this rule a name.");
      return;
    }

    startTransition(async () => {
      const res = await createRuleAction({
        name: name.trim(),
        watchId: watchScope ? watchScope : null,
        channel,
        target: channel === "in_app" ? undefined : target.trim(),
        minRelevance,
        minImportance,
        digest,
        sentiments,
        enabled: true,
      });

      if (!res.ok) {
        setFormError(res.error.message);
        return;
      }

      notify("Notification rule added", "success");
      setModalOpen(false);
      onChanged();
    });
  }

  function handleConfirmDelete() {
    if (!deletingRule) return;
    startTransition(async () => {
      const res = await deleteRuleAction({ ruleId: deletingRule.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        setDeletingRule(null);
        return;
      }
      notify("Rule deleted", "success");
      setDeletingRule(null);
      onChanged();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Alert rules</h2>
          <p className="text-xs text-muted-foreground">
            Choose when and where matching stories notify you.
          </p>
        </div>
        <Button onClick={openNewModal} className="min-h-[40px]">
          <Plus className="mr-1.5 h-4 w-4" />
          Add rule
        </Button>
      </div>

      {visibleRules.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title="No alert rules yet"
          hint="Add an in-app, Slack, or webhook rule to get notified when important stories match."
          action={
            <Button onClick={openNewModal} className="min-h-[40px]">
              Add rule
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visibleRules.map((rule) => (
            <Card key={rule.id} className="flex flex-col justify-between gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {rule.name}
                    </span>
                    <Badge tone={rule.enabled ? "green" : "grey"}>
                      {rule.enabled ? "Enabled" : "Disabled"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {rule.watch_id
                      ? `Watch: ${watchNameById.get(rule.watch_id) ?? "Selected watch"}`
                      : "All watches in workspace"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setDeletingRule(rule)}
                  aria-label={`Delete rule ${rule.name}`}
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-muted-foreground hover:bg-fill-tertiary hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="blue">
                  {rule.channel === "slack" ? (
                    <MessageSquare className="mr-1 inline h-3 w-3" />
                  ) : rule.channel === "webhook" ? (
                    <Globe className="mr-1 inline h-3 w-3" />
                  ) : (
                    <Bell className="mr-1 inline h-3 w-3" />
                  )}
                  {CHANNEL_LABEL[rule.channel]}
                </Badge>
                <Badge tone="grey">Min relevance {rule.min_relevance}%</Badge>
                <Badge tone="grey" className="capitalize">
                  {rule.min_importance}+ importance
                </Badge>
                <Badge tone="grey" className="capitalize">
                  {rule.digest}
                </Badge>
              </div>

              {rule.target && (
                <p className="truncate rounded-lg bg-fill-tertiary px-2.5 py-1.5 text-xs text-muted-foreground">
                  {rule.target}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add alert rule" size="md">
        <form onSubmit={handleCreateRule} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="rule-name" className="text-xs font-semibold text-foreground">
              Rule name <span className="text-destructive">*</span>
            </label>
            <input
              id="rule-name"
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. High-priority Slack alerts"
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rule-watch" className="text-xs font-semibold text-foreground">
              Applies to
            </label>
            <select
              id="rule-watch"
              value={watchScope}
              onChange={(e) => setWatchScope(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">All watches</option>
              {watches.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rule-channel" className="text-xs font-semibold text-foreground">
              Destination
            </label>
            <select
              id="rule-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as TrendRule["channel"])}
              className={INPUT_CLASS}
            >
              <option value="in_app">In the app</option>
              <option value="slack">Slack (incoming webhook)</option>
              <option value="webhook">Webhook (JSON POST)</option>
            </select>
          </div>

          {(channel === "slack" || channel === "webhook") && (
            <div className="space-y-1.5">
              <label htmlFor="rule-target" className="text-xs font-semibold text-foreground">
                Public HTTPS address <span className="text-destructive">*</span>
              </label>
              <input
                id="rule-target"
                type="url"
                required
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={
                  channel === "slack"
                    ? "https://hooks.slack.com/services/..."
                    : "https://example.com/webhooks/trends"
                }
                className={INPUT_CLASS}
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="rule-relevance" className="text-xs font-semibold text-foreground">
                Min relevance
              </label>
              <input
                id="rule-relevance"
                type="number"
                min={0}
                max={100}
                value={minRelevance}
                onChange={(e) => setMinRelevance(Number(e.target.value))}
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rule-importance" className="text-xs font-semibold text-foreground">
                Min importance
              </label>
              <select
                id="rule-importance"
                value={minImportance}
                onChange={(e) =>
                  setMinImportance(e.target.value as TrendRule["min_importance"])
                }
                className={INPUT_CLASS}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rule-digest" className="text-xs font-semibold text-foreground">
                Delivery
              </label>
              <select
                id="rule-digest"
                value={digest}
                onChange={(e) => setDigest(e.target.value as TrendRule["digest"])}
                className={INPUT_CLASS}
              >
                <option value="immediate">Instant</option>
                <option value="daily">Daily digest</option>
                <option value="weekly">Weekly digest</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-foreground">
              Sentiments (optional — leave empty for all)
            </span>
            <div className="flex flex-wrap gap-2">
              {SENTIMENTS.map((s) => {
                const active = sentiments.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleSentiment(s)}
                    className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-medium capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      active
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border/60 pt-4">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setModalOpen(false)}
              disabled={isPending}
              className="min-h-[40px]"
            >
              Cancel
            </Button>
            <Button type="submit" loading={isPending} className="min-h-[40px]">
              Save rule
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingRule)}
        title="Delete alert rule"
        message={
          deletingRule
            ? `Delete "${deletingRule.name}"? You will stop receiving alerts from this rule.`
            : ""
        }
        confirmLabel="Delete rule"
        destructive
        busy={isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingRule(null)}
      />
    </div>
  );
}

