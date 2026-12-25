"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Clock, FileText, Loader2, Play, Plus } from "lucide-react";
import { localDayKey, monthGrid, postMoment, shiftMonth, suggestedTime } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { CalendarPostModal } from "./CalendarPostModal";
import { timeOf, toneColor, type CalendarPost } from "./types";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHOWN = 3;

const dayTitle = (key: string) => {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  // A fixed language: the server and the browser must write the same words.
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
};

interface CalendarViewProps {
  posts: CalendarPost[];
  month: string;
  /** Publishing edit access: add posts, change the schedule. */
  canManage: boolean;
}

export function CalendarView({ posts, month, canManage }: CalendarViewProps) {
  const router = useRouter();
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // Which day a post falls on depends on the viewer's clock, which the server does not know.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), [posts]);

  // While a post is on its way out, look again every few seconds (for two minutes at most) so its result shows.
  const sending = posts
    .filter((p) => p.status === "publishing" || (p.status === "scheduled" && p.scheduledFor && Date.parse(p.scheduledFor) <= Date.now()))
    .map((p) => p.id)
    .join();
  useEffect(() => {
    if (!sending) return;
    let tries = 0;
    const timer = setInterval(() => {
      router.refresh();
      if (++tries >= 24) clearInterval(timer);
    }, 5000);
    return () => clearInterval(timer);
  }, [sending, router]);

  const days = monthGrid(month);
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const today = now ? localDayKey(now) : null;

  const byDay = new Map<string, { post: CalendarPost; at: string }[]>();
  if (now) {
    for (const post of posts) {
      const at = postMoment(post);
      if (!at) continue;
      const key = localDayKey(new Date(at));
      byDay.set(key, [...(byDay.get(key) ?? []), { post, at }]);
    }
    for (const list of byDay.values()) list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }
  // Previous and next in the post window walk the grid in date order.
  const ordered = days.flatMap((d) => byDay.get(d.key) ?? []).map((e) => e.post);
  const openIndex = ordered.findIndex((p) => p.id === openId);
  const openPost = openIndex >= 0 ? ordered[openIndex]! : null;
  const emptyMonth = Boolean(now) && !days.some((d) => d.inMonth && byDay.has(d.key));

  const go = (key: string) => router.push(`/calendar?month=${key}`);
  const canAdd = (key: string) => canManage && now !== null && suggestedTime(key, now) !== null;
  const dayList = openDay ? byDay.get(openDay) ?? [] : [];

  const navButton = "panel flex h-9 w-9 items-center justify-center !p-0 text-muted-foreground hover:text-foreground";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => go(shiftMonth(month, -1))} aria-label="Previous month" className={navButton}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => go(shiftMonth(month, 1))} aria-label="Next month" className={navButton}>
          <ChevronRight className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => go(localDayKey(new Date()).slice(0, 7))} className="panel h-9 !px-3 !py-0 text-xs font-semibold text-foreground">
          Today
        </button>
        <h2 className="ml-auto text-base font-semibold text-foreground md:text-lg">{monthName}</h2>
      </div>

      {emptyMonth && (
        <p className="text-xs text-muted-foreground">
          Nothing is on the calendar for {monthName} yet.{canManage ? " Use the + on a day to add a post." : ""}
        </p>
      )}

      <div className="card overflow-hidden !p-0">
        <div className="grid grid-cols-7 border-b border-border bg-[var(--fill-tertiary)] py-2 text-center text-[11px] font-semibold text-muted-foreground">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d, i) => {
            const list = byDay.get(d.key) ?? [];
            const isToday = d.key === today;
            return (
              <div
                key={d.key}
                className={`group relative min-h-[64px] min-w-0 border-border p-1 sm:min-h-[112px] sm:p-1.5 ${i % 7 !== 6 ? "border-r" : ""} ${i < 35 ? "border-b" : ""}`}
              >
                <div className={d.inMonth ? undefined : "opacity-40"}>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setOpenDay(d.key)}
                      aria-label={`${dayTitle(d.key)}: ${list.length} ${list.length === 1 ? "post" : "posts"}`}
                      aria-current={isToday ? "date" : undefined}
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                        isToday ? "bg-[var(--accent-green)] text-ctaText" : "text-foreground hover:bg-[var(--fill-secondary)]"
                      }`}
                    >
                      {d.day}
                    </button>
                    {canAdd(d.key) && (
                      <Link
                        href={`/publishing/new?date=${d.key}`}
                        aria-label={`Create a post for ${dayTitle(d.key)}`}
                        className="hidden rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-[var(--fill-secondary)] hover:text-foreground focus:opacity-100 group-hover:opacity-100 sm:block"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>

                  <div className="mt-1 hidden space-y-1 sm:block">
                    {list.slice(0, SHOWN).map(({ post, at }) => (
                      <button
                        key={post.id}
                        type="button"
                        onClick={() => setOpenId(post.id)}
                        title={`${timeOf(at)} · ${post.status} · ${post.caption || "Untitled post"}`}
                        className="flex w-full min-w-0 items-center gap-1 rounded-md bg-[var(--fill-tertiary)] py-1 pl-1.5 pr-1 text-left text-[11px] text-foreground hover:bg-[var(--fill-secondary)]"
                        style={{ borderLeft: `2.5px solid ${toneColor(post.status)}` }}
                      >
                        <PlatformBadge platform={post.platform} iconOnly className="shrink-0" />
                        <span className="truncate">{post.caption || "Untitled post"}</span>
                      </button>
                    ))}
                    {list.length > SHOWN && (
                      <button type="button" onClick={() => setOpenDay(d.key)} className="px-1.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground">
                        +{list.length - SHOWN} more
                      </button>
                    )}
                  </div>

                  {/* On a phone a day is too narrow for titles: dots, and a tap opens the day. */}
                  <div className="mt-1 flex flex-wrap justify-center gap-0.5 sm:hidden" aria-hidden="true">
                    {list.slice(0, 6).map(({ post }) => (
                      <span key={post.id} className="h-1.5 w-1.5 rounded-full" style={{ background: toneColor(post.status) }} />
                    ))}
                  </div>
                </div>
                <button type="button" onClick={() => setOpenDay(d.key)} tabIndex={-1} aria-hidden="true" className="absolute inset-0 sm:hidden" />
              </div>
            );
          })}
        </div>
      </div>

      <Modal open={openDay !== null} onClose={() => setOpenDay(null)} title={openDay ? dayTitle(openDay) : "Day"} size="lg">
        {openDay && (
          <div className="space-y-4">
            {dayList.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Nothing scheduled for this day yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {dayList.map(({ post, at }) => (
                  <Tile key={post.id} post={post} at={at} onOpen={() => setOpenId(post.id)} />
                ))}
              </div>
            )}
            {canAdd(openDay) && (
              <Link href={`/publishing/new?date=${openDay}`} className="btn-primary flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl text-xs">
                <Plus className="h-4 w-4" />
                Create post for this day
              </Link>
            )}
          </div>
        )}
      </Modal>

      {openPost && (
        <CalendarPostModal
          key={openPost.id}
          post={openPost}
          canManage={canManage}
          onPrev={openIndex > 0 ? () => setOpenId(ordered[openIndex - 1]!.id) : undefined}
          onNext={openIndex < ordered.length - 1 ? () => setOpenId(ordered[openIndex + 1]!.id) : undefined}
          onChanged={() => router.refresh()}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

/** A square thumbnail of one post, the way the day window lists them. */
function Tile({ post, at, onOpen }: { post: CalendarPost; at: string; onOpen: () => void }) {
  const file = post.files[0];
  const Icon = post.status === "published" ? CheckCircle2 : post.status === "failed" ? AlertCircle : post.status === "publishing" ? Loader2 : Clock;
  const picture = file && (file.thumb ?? (file.kind === "image" ? file.url : null));
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${post.accountName ?? "Post"} at ${timeOf(at)}, ${post.status}: ${post.caption || "Untitled post"}`}
      className="group relative aspect-square overflow-hidden rounded-lg bg-[var(--fill-tertiary)] text-left"
    >
      {picture ? (
        <img src={picture} alt="" className="h-full w-full object-cover" />
      ) : file?.kind === "video" && file.url ? (
        <video src={file.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
      ) : file?.kind === "pdf" ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-[10px] font-semibold text-muted-foreground">
          <FileText className="h-5 w-5" />
          PDF document
        </span>
      ) : (
        <span className="mx-2 mt-8 line-clamp-3 text-center text-[11px] text-muted-foreground sm:line-clamp-4">{post.caption || "Untitled post"}</span>
      )}
      {file?.kind === "video" && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white">
            <Play className="h-3.5 w-3.5" fill="currentColor" />
          </span>
        </span>
      )}
      <span className="absolute left-1.5 top-1.5">
        <PlatformBadge platform={post.platform} iconOnly />
      </span>
      <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60" style={{ color: toneColor(post.status) }}>
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{timeOf(at)}</span>
      <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-xs font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        View post
      </span>
    </button>
  );
}
