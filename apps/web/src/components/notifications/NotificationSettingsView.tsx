"use client";

import { useState, useTransition } from "react";
import { Bell, Mail, Save } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { saveNotificationPrefsAction } from "@/app/(app)/notifications/actions";

export interface NotificationPref {
  type: string;
  inApp: boolean;
  email: boolean;
}

const NOTIFICATION_TYPES: {
  type: string;
  label: string;
  description: string;
}[] = [
  {
    type: "assigned_for_review",
    label: "Assigned for review",
    description: "When a teammate sends a post for your approval.",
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
    description: "When someone mentions you in a comment.",
  },
  {
    type: "comment",
    label: "New comment",
    description: "When someone comments on a post you sent for review, or a task you are on.",
  },
  {
    type: "plan_posts_made",
    label: "Planned posts ready",
    description: "When the posts you had made from a plan are ready to check, or making them stopped.",
  },
  {
    type: "plan_ready",
    label: "Next plan ready",
    description: "When a plan that made itself is ready to check, or could not be made and why.",
  },
  {
    type: "ticket_assigned",
    label: "Task for you",
    description: "When someone gives you a task on the team board.",
  },
  {
    type: "ticket_review",
    label: "Task to check",
    description: "When a task is waiting for you to accept it.",
  },
  {
    type: "ticket_decision",
    label: "Task accepted or sent back",
    description: "When your task on the board is accepted or sent back.",
  },
  {
    type: "ticket_overdue",
    label: "Task overdue",
    description: "When a task you are on passes its due date, if your workspace has that task rule on.",
  },
  {
    type: "post_published",
    label: "Post published",
    description: "When a post you scheduled or sent for review is published.",
  },
  {
    type: "post_failed",
    label: "Post failed",
    description: "When a post you scheduled or sent for review could not be published.",
  },
  {
    type: "channel_needs_reconnect",
    label: "Channel needs reconnect",
    description: "When a connected channel's login stops working (owners and admins).",
  },
  {
    type: "credits_low",
    label: "Credits low",
    description: "When your workspace credit balance drops low.",
  },
  {
    type: "data_export_ready",
    label: "Export ready",
    description: "When a workspace data export you asked for can be downloaded.",
  },
  {
    type: "trend_alert",
    label: "Trend alert",
    description: "When a trend watch discovers a matching story.",
  },
];

interface NotificationSettingsViewProps {
  /** What the person has saved so far. Anything not saved is on (in the app and by email). */
  initialPrefs: NotificationPref[];
  /** Whether email is switched off for the whole account (Settings > profile). */
  emailOffForAccount?: boolean;
}

export function NotificationSettingsView({ initialPrefs, emailOffForAccount = false }: NotificationSettingsViewProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [prefs, setPrefs] = useState<NotificationPref[]>(() =>
    NOTIFICATION_TYPES.map((t) => {
      const saved = initialPrefs.find((p) => p.type === t.type);
      return { type: t.type, inApp: saved?.inApp ?? true, email: saved?.email ?? true };
    }),
  );

  function toggle(type: string, key: "inApp" | "email") {
    setPrefs((prev) => prev.map((p) => (p.type === type ? { ...p, [key]: !p[key] } : p)));
  }

  function handleSave() {
    startTransition(async () => {
      const res = await saveNotificationPrefsAction({ prefs });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Preferences saved", "success");
    });
  }

  return (
    <Card className="space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Notification preferences
          </h2>
          <p className="text-xs text-muted-foreground">
            Choose which events notify you in the app and which also reach you by email.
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

      {emailOffForAccount && (
        <p role="note" className="panel !p-3 text-xs text-muted-foreground">
          Email notifications are switched off for your whole account, so no emails are sent whatever you choose below.
        </p>
      )}

      <div className="space-y-2">
        {NOTIFICATION_TYPES.map((item) => {
          const pref = prefs.find((p) => p.type === item.type);
          const inApp = pref?.inApp ?? true;
          const email = pref?.email ?? true;

          return (
            <div
              key={item.type}
              className="panel flex flex-col justify-between gap-3 !px-4 !py-3 sm:flex-row sm:items-center"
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
                  onClick={() => toggle(item.type, "inApp")}
                  className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    inApp
                      ? "bg-primary/15 text-primary ring-1 ring-primary/40"
                      : "panel !px-3 !py-1.5 text-muted-foreground"
                  }`}
                >
                  <Bell className="h-3.5 w-3.5" />
                  In-app: {inApp ? "On" : "Off"}
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={email}
                  aria-label={`Email notifications for ${item.label}`}
                  onClick={() => toggle(item.type, "email")}
                  className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    email
                      ? "bg-primary/15 text-primary ring-1 ring-primary/40"
                      : "panel !px-3 !py-1.5 text-muted-foreground"
                  }`}
                >
                  <Mail className="h-3.5 w-3.5" />
                  Email: {email ? "On" : "Off"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
