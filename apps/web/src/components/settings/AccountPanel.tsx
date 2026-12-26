"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellOff, KeyRound, LogOut, Moon, Sun, User } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useTheme } from "@/lib/client/theme";
import { useBackgroundMotion } from "@/lib/client/motion";
import { logout } from "@/app/auth/actions";
import { setEmailNotificationsAction, updateMyNameAction } from "@/app/(app)/settings/actions";

interface AccountPanelProps {
  name: string;
  email: string;
  roleLabel: string;
  emailNotifications: boolean;
}

export function AccountPanel({ name, email, roleLabel, emailNotifications }: AccountPanelProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [draft, setDraft] = useState(name);
  const [isPending, startTransition] = useTransition();
  const changed = draft.trim() !== name && draft.trim().length > 0;

  function saveName(e: React.FormEvent) {
    e.preventDefault();
    if (!changed) return;
    startTransition(async () => {
      const res = await updateMyNameAction({ name: draft.trim() });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Your name is saved.", "success");
        router.refresh();
      }
    });
  }

  function toggleEmail() {
    startTransition(async () => {
      const res = await setEmailNotificationsAction({ enabled: !emailNotifications });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify(res.data.enabled ? "Email notifications are on." : "Email notifications are off.", "success");
        router.refresh();
      }
    });
  }

  return (
    <Card className="space-y-4 p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <User className="h-4 w-4 text-primary" /> Your account
      </h2>

      <form onSubmit={saveName} className="space-y-1.5">
        <label htmlFor="me-name" className="text-xs font-semibold text-foreground">
          Name
        </label>
        <div className="flex gap-2">
          <input id="me-name" value={draft} maxLength={80} onChange={(e) => setDraft(e.target.value)} className="input w-full" />
          <Button type="submit" variant="ghost" disabled={!changed || isPending} className="min-h-[40px] text-xs">
            Save
          </Button>
        </div>
      </form>

      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold text-foreground">Email</dt>
          <dd className="mt-0.5 break-all text-muted-foreground">{email}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-foreground">Role in this workspace</dt>
          <dd className="mt-0.5 text-muted-foreground">{roleLabel}</dd>
        </div>
      </dl>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-foreground">Email notifications</p>
        <p className="text-xs text-muted-foreground">
          {emailNotifications ? "On." : "Off."} The bell in the app always works.{" "}
          <Link href="/settings/notifications" className="font-semibold text-primary underline">
            Choose which ones
          </Link>
        </p>
        <Button variant="ghost" onClick={toggleEmail} disabled={isPending} className="min-h-[40px] text-xs">
          {emailNotifications ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
          {emailNotifications ? "Turn off all email" : "Turn email on"}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-border/60 pt-3">
        <Link href="/forgot-password" className="btn-ghost inline-flex min-h-[40px] items-center gap-1.5 text-xs">
          <KeyRound className="h-3.5 w-3.5" /> Change password (by email)
        </Link>
        <form action={logout}>
          <Button type="submit" variant="ghost" className="min-h-[40px] text-xs">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </Button>
        </form>
      </div>
    </Card>
  );
}

export function AppearancePanel() {
  const [theme, setTheme] = useTheme();
  const [moving, setMoving] = useBackgroundMotion();
  return (
    <Card className="space-y-3 p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        {theme === "dark" ? <Moon className="h-4 w-4 text-primary" /> : <Sun className="h-4 w-4 text-primary" />} Appearance
      </h2>
      <p className="text-xs text-muted-foreground">Dark or light, remembered on this device.</p>
      <div className="flex gap-2" role="group" aria-label="Theme">
        {(["dark", "light"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={theme === t}
            onClick={() => setTheme(t)}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold ${
              theme === t ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "panel !px-4 !py-2 text-muted-foreground"
            }`}
          >
            {t === "dark" ? "Dark" : "Light"}
          </button>
        ))}
      </div>
      <label className="flex min-h-[40px] cursor-pointer items-center justify-between gap-3 border-t border-border/60 pt-3">
        <span>
          <span className="block text-xs font-semibold text-foreground">Moving background</span>
          <span className="block text-xs text-muted-foreground">Turn it off for a still picture, or to save battery.</span>
        </span>
        <input type="checkbox" checked={moving} onChange={(e) => setMoving(e.target.checked)} className="h-4 w-4 shrink-0 accent-primary" />
      </label>
    </Card>
  );
}
