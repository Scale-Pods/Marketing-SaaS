"use client";

import { useState, useTransition } from "react";
import { Bell, Mail, Save } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  saveNotificationPrefs,
  type NotificationPref,
} from "./pending-actions";

const NOTIFICATION_TYPES: {
  type: string;
  label: string;
  description: string;
}[] = [
  {
    type: "assigned_for_review",
    label: "Assigned for review",
    description: "When a teammate assigns a post to you for approval.",
  },
  {
    type: "approved",
    label: "Approved",
    description: "When your submitted post is approved.",
  },
  {
    type: "sent_back",
    label: "Sent back",
    description: "When a reviewer requests changes on a post.",
  },
  {
    type: "mentioned",
    label: "Mentioned",
    description: "When someone mentions you in a review comment.",
  },
  {
    type: "post_published",
    label: "Post published",
    description: "When a scheduled post finishes publishing.",
  },
  {
    type: "post_failed",
    label: "Post failed",
    description: "When a scheduled post fails to publish.",
  },
  {
    type: "channel_needs_reconnect",
    label: "Channel needs reconnect",
    description: "When a connected social account token expires.",
  },
  {
    type: "credits_low",
    label: "Credits low",
    description: "When your workspace credit balance drops low.",
  },
  {
    type: "trend_alert",
    label: "Trend alert",
    description: "When a trend watch discovers a matching story.",
  },
];

export function NotificationSettingsView() {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [prefs, setPrefs] = useState<NotificationPref[]>(() =>
    NOTIFICATION_TYPES.map((t) => ({
      type: t.type,
      inApp: true,
      email: false,
    })),
  );

  function toggleInApp(type: string) {
    setPrefs((prev) =>
      prev.map((p) => (p.type === type ? { ...p, inApp: !p.inApp } : p)),
    );
  }

  function handleSave() {
    startTransition(async () => {
      const res = await saveNotificationPrefs(prefs);
      if (!res.ok) notify(res.error.message, "error");
      else notify("Preferences saved", "success");
    });
  }

  return (
    <Card className="space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-foreground">
            Notification preferences
          </h2>
          <p className="text-xs text-muted-foreground">
            Choose which events notify you inside the app.
          </p>
        </div>

        <Button
          type="button"
          onClick={handleSave}
          loading={isPending}
          className="min-h-[40px]"
        >
          <Save className="mr-1.5 h-4 w-4" />
          Save preferences
        </Button>
      </div>

      <div className="space-y-2">
        {NOTIFICATION_TYPES.map((item) => {
          const pref = prefs.find((p) => p.type === item.type);
          const inApp = pref?.inApp ?? true;

          return (
            <div
              key={item.type}
              className="flex flex-col justify-between gap-3 rounded-xl border border-glass-border bg-panel/50 px-4 py-3 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">
                  {item.label}
                </p>
                <p className="text-xs text-muted-foreground">
                  {item.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 sm:flex-shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={inApp}
                  aria-label={`In-app notifications for ${item.label}`}
                  onClick={() => toggleInApp(item.type)}
                  className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    inApp
                      ? "border-primary/40 bg-primary/15 text-primary"
                      : "border-glass-border bg-background/60 text-muted-foreground"
                  }`}
                >
                  <Bell className="h-3.5 w-3.5" />
                  In-app: {inApp ? "On" : "Off"}
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={false}
                  disabled
                  aria-label={`Email notifications for ${item.label} (coming soon)`}
                  className="inline-flex min-h-[36px] cursor-not-allowed items-center gap-2 rounded-xl border border-glass-border bg-background/40 px-3 py-1.5 text-xs text-muted-foreground opacity-60"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>Email</span>
                  <Badge tone="grey">Coming soon</Badge>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
