"use client";

import React, { useState, useRef, useEffect, useTransition, useCallback } from "react";
import Link from "next/link";
import { Bell, CheckCheck, Info, Settings } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import type { NotificationRow } from "@growth-os/db";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/ui/Toast";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/app/notifications/actions";

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  href: string | null;
}

/** Realtime is the fast path; this slower check keeps the count right if the live connection drops. */
const POLL_MS = 60_000;

/** The signed-in person's notifications in this workspace. Row-level security returns only their own rows. */
export function NotificationBell({ orgId }: { orgId: string }) {
  const { notify } = useToast();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);

  const load = useCallback(async () => {
    const supabase = (supabaseRef.current ??= createClient());
    const [list, unread] = await Promise.all([
      supabase.from("notifications").select("*").eq("org_id", orgId).order("created_at", { ascending: false }).limit(15),
      supabase.from("notifications").select("id", { count: "exact", head: true }).eq("org_id", orgId).is("read_at", null),
    ]);
    if (list.error || unread.error) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setNotifications(
      ((list.data ?? []) as NotificationRow[]).map((r) => ({
        id: r.id,
        title: r.title,
        body: r.body ?? "",
        createdAt: r.created_at,
        readAt: r.read_at,
        // only paths inside this app
        href: r.link?.startsWith("/") && !r.link.startsWith("//") ? r.link : null,
      })),
    );
    setUnreadCount(unread.count ?? 0);
  }, [orgId]);

  useEffect(() => {
    const supabase = (supabaseRef.current ??= createClient());
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    // Join only once the signed-in token is on the socket: joining earlier is refused and no events ever arrive.
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase
        .channel(`notifications:${orgId}:${crypto.randomUUID()}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `org_id=eq.${orgId}` }, () => void load())
        // catch anything that arrived while connecting
        .subscribe((status) => status === "SUBSCRIBED" && void load());
    });
    const timer = setInterval(() => void load(), POLL_MS);
    void load();
    return () => {
      cancelled = true;
      clearInterval(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [orgId, load]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && open) {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function handleMarkAll() {
    startTransition(async () => {
      const res = await markAllNotificationsReadAction();
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Marked all as read", "success");
        await load();
      }
    });
  }

  /** Opening a notification reads it. */
  function handleOpenItem(item: NotificationItem) {
    setOpen(false);
    if (item.readAt) return;
    startTransition(async () => {
      const res = await markNotificationReadAction({ id: item.id });
      if (!res.ok) notify(res.error.message, "error");
      else await load();
    });
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        title="Notifications"
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => {
          if (!open) void load();
          setOpen(!open);
        }}
        className="relative min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center border border-border/80 bg-panel text-muted-foreground hover:text-foreground hover:bg-fill-secondary transition-all focus:outline-none focus:ring-2 focus:ring-primary/40"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-[10px] font-bold leading-[18px] text-white text-center">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification list"
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-glass-border bg-background shadow-2xl z-50 overflow-hidden animate-in fade-in-50 zoom-in-95 duration-100"
        >
          <div className="p-3.5 border-b border-glass-border flex items-center justify-between bg-card">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-foreground">Notifications</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-destructive/15 text-destructive border border-destructive/25">
                  {unreadCount} new
                </span>
              )}
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAll}
                className="text-[11px] text-primary hover:underline flex items-center gap-1 font-medium transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border/20">
            {failed ? (
              <p role="alert" className="py-8 px-4 text-center text-xs text-muted-foreground">
                Could not load your notifications. Close this and try again.
              </p>
            ) : notifications.length === 0 ? (
              <div className="py-8 px-4 text-center flex flex-col items-center justify-center space-y-2">
                <div className="w-10 h-10 rounded-xl bg-fill-tertiary flex items-center justify-center text-muted-foreground border border-glass-border">
                  <CheckCheck className="w-5 h-5 text-primary" />
                </div>
                <div className="text-xs font-semibold text-foreground">
                  You&apos;re all caught up
                </div>
                <p className="text-[11px] text-muted-foreground max-w-[200px]">
                  No new notifications right now. Alerts will appear here.
                </p>
              </div>
            ) : (
              notifications.map((item) => {
                const timeAgo = formatDistanceToNow(new Date(item.createdAt), { addSuffix: true });
                const isUnread = !item.readAt;

                const content = (
                  <div
                    className={`p-3.5 flex items-start gap-3 hover:bg-fill-quaternary transition-colors ${
                      isUnread ? "bg-primary/5" : ""
                    }`}
                  >
                    <div className="w-7 h-7 rounded-lg bg-fill-tertiary flex items-center justify-center text-primary shrink-0 mt-0.5 border border-glass-border">
                      <Info className="w-3.5 h-3.5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground truncate">
                          {item.title}
                        </span>
                        <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                          {timeAgo}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground line-clamp-1 mt-0.5">
                        {item.body}
                      </p>
                    </div>
                  </div>
                );

                return item.href ? (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => handleOpenItem(item)}
                    className="block focus:outline-none focus:bg-fill-quaternary"
                  >
                    {content}
                  </Link>
                ) : (
                  <button key={item.id} type="button" onClick={() => handleOpenItem(item)} className="block w-full text-left">
                    {content}
                  </button>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between border-t border-glass-border bg-card px-3.5 py-2.5 text-[11px]">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="font-semibold text-primary hover:underline"
            >
              View all notifications &rarr;
            </Link>
            <Link
              href="/settings/notifications"
              onClick={() => setOpen(false)}
              aria-label="Notification preferences"
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
            >
              <Settings className="h-3.5 w-3.5" />
              Preferences
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
