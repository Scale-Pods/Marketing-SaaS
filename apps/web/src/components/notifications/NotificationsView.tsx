"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Bell, Check, CheckCheck, ExternalLink, Settings } from "lucide-react";
import type { NotificationRow } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/app/notifications/actions";

interface NotificationsViewProps {
  notifications: NotificationRow[];
}

function formatTypeLabel(type: string): string {
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function NotificationsView({ notifications }: NotificationsViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [readFilter, setReadFilter] = useState<"all" | "unread">("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const types = useMemo(() => {
    const set = new Set(notifications.map((n) => n.type));
    return ["all", ...Array.from(set)];
  }, [notifications]);

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (readFilter === "unread" && n.read_at !== null) return false;
      if (typeFilter !== "all" && n.type !== typeFilter) return false;
      return true;
    });
  }, [notifications, readFilter, typeFilter]);

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  function handleMarkAll() {
    startTransition(async () => {
      const res = await markAllNotificationsReadAction();
      if (!res.ok) notify(res.error.message, "error");
      else notify("Marked all as read", "success");
    });
  }

  function handleMarkOne(id: string) {
    startTransition(async () => {
      const res = await markNotificationReadAction({ id });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Marked as read", "success");
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-glass-border bg-panel/60 p-1">
            <button
              type="button"
              aria-pressed={readFilter === "all"}
              onClick={() => setReadFilter("all")}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                readFilter === "all"
                  ? "bg-primary text-ctaText"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              aria-pressed={readFilter === "unread"}
              onClick={() => setReadFilter("unread")}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                readFilter === "unread"
                  ? "bg-primary text-ctaText"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {types.length > 1 && (
            <select
              aria-label="Filter by notification type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-glass-border bg-panel/60 px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {types.map((t) => (
                <option key={t} value={t}>
                  {t === "all" ? "All types" : formatTypeLabel(t)}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              loading={isPending}
              onClick={handleMarkAll}
              className="min-h-[40px]"
            >
              <CheckCheck className="mr-1.5 h-4 w-4" />
              Mark all read
            </Button>
          )}
          <Link
            href="/settings/notifications"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-glass-border bg-panel/60 px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Settings className="h-4 w-4 text-primary" />
            Preferences
          </Link>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<CheckCheck className="h-5 w-5 text-primary" />}
          title="You're all caught up"
          hint={
            readFilter === "unread"
              ? "You have no unread notifications."
              : "Notifications for approvals, scheduled posts, credits, and trend alerts will appear here."
          }
        />
      ) : (
        <div className="space-y-2">
          {filtered.map((item) => {
            const unread = !item.read_at;
            return (
              <div
                key={item.id}
                className={`flex flex-col justify-between gap-3 rounded-xl border border-glass-border px-4 py-3.5 sm:flex-row sm:items-center ${
                  unread ? "bg-primary/5" : "bg-panel/50"
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-glass-border bg-fill-tertiary text-primary">
                    <Bell className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {item.title}
                      </span>
                      <Badge tone={unread ? "blue" : "grey"}>
                        {formatTypeLabel(item.type)}
                      </Badge>
                      {unread && <Badge tone="orange">Unread</Badge>}
                    </div>
                    {item.body && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {item.body}
                      </p>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      {formatDistanceToNow(new Date(item.created_at), {
                        addSuffix: true,
                      })}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:flex-shrink-0">
                  {item.link && (
                    <Link
                      href={item.link}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-glass-border bg-background/60 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-panel"
                    >
                      Open
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                  {unread && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={isPending}
                      onClick={() => handleMarkOne(item.id)}
                      className="min-h-[36px]"
                    >
                      <Check className="mr-1 h-3.5 w-3.5" />
                      Mark read
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
