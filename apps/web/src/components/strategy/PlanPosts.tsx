"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, Film, Image as ImageIcon, Layers, LayoutGrid, List } from "lucide-react";
import { clsx } from "clsx";
import { BUYER_STAGES, PLAN_FORMATS, PLAN_POST_LABEL, planFormat, planRunLabel, studioFor, type PlanPostState, type PlanPostView } from "@growth-os/shared";
import type { CalendarItem } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { planDay } from "@/lib/plan-day";

/** A planned post with where it stands, and its picture once it has one. */
export interface PlanPostCard extends CalendarItem {
  view: PlanPostView;
  thumb: string | null;
  /** How it stands while the app makes it by itself, or why it could not. */
  auto: ReturnType<typeof planRunLabel>;
}

const TONE: Record<PlanPostState, BadgeTone> = { to_make: "grey", missed: "grey", started: "blue", ready: "blue", sent_back: "orange", in_review: "orange", approved: "green", scheduled: "green", published: "green" };
const ORDER: PlanPostState[] = ["published", "scheduled", "approved", "in_review", "sent_back", "ready", "started", "to_make", "missed"];
const ACTION: Record<PlanPostState, string> = { to_make: "Make this post", missed: "Make it anyway", started: "Carry on", ready: "Open the post", sent_back: "See what to change", in_review: "Open the post", approved: "Open the post", scheduled: "Open the post", published: "Open the post" };
const ICON = { picture: ImageIcon, carousel: Layers, video: Film };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY = 86_400_000;
/** Days are handled as UTC midnights of the stored YYYY-MM-DD, so no time zone can shift a post to another day. */
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Whole weeks covering every dated post (at most ten weeks, so one stray date cannot draw a year). */
function grid(dates: string[]): number[][] {
  const times = dates.map(at).filter((t) => !Number.isNaN(t));
  if (times.length === 0) return [];
  const first = Math.min(...times);
  const start = first - new Date(first).getUTCDay() * DAY;
  const last = Math.min(Math.max(...times), start + 69 * DAY);
  const end = last + (6 - new Date(last).getUTCDay()) * DAY;
  const weeks: number[][] = [];
  for (let w = start; w <= end; w += 7 * DAY) weeks.push(Array.from({ length: 7 }, (_, i) => w + i * DAY));
  return weeks;
}

function PostCard({ post, today, canSchedule }: { post: PlanPostCard; today: string; canSchedule: boolean }) {
  const { state, itemId, href } = post.view;
  const Icon = ICON[studioFor(post.content_type)];
  const dayLeft = post.scheduled_date !== null && post.scheduled_date >= today;
  return (
    <li className="panel relative flex gap-3 !p-3 transition-colors focus-within:ring-2 focus-within:ring-primary hover:bg-fill-secondary">
      <span className="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-fill-tertiary text-muted-foreground">
        {post.thumb ? <img src={post.thumb} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Icon className="h-5 w-5" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">{post.scheduled_date ? planDay(post.scheduled_date) : "Any day"}</span>
          <Badge tone={post.auto ? (post.auto.busy ? "blue" : "orange") : TONE[state]}>{post.auto?.label ?? PLAN_POST_LABEL[state]}</Badge>
        </div>
        {/* The link covers the whole card; the schedule link sits above it. */}
        {post.auto?.busy ? (
          // The app is on it: opening a studio now would make it twice.
          <span className="text-sm font-semibold text-foreground">{post.title}</span>
        ) : (
          <Link href={href} className="text-sm font-semibold text-foreground after:absolute after:inset-0 focus-visible:outline-none">
            {post.title}
          </Link>
        )}
        {post.auto?.note ? <p className="text-xs text-muted-foreground">{post.auto.note}</p> : post.hook && <p className="line-clamp-2 text-xs text-muted-foreground">{post.hook}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <PlatformBadge platform={post.platform.toLowerCase()} />
          <span className="text-muted-foreground">
            {[PLAN_FORMATS[planFormat(post.content_type, post.platform)], BUYER_STAGES.find((s) => s.id === post.stage)?.label].filter(Boolean).join(" · ")}
          </span>
          {state === "approved" && canSchedule ? (
            <Link href={`/publishing/new?item=${itemId}`} className="relative z-[1] ml-auto font-semibold text-primary hover:underline">
              {dayLeft ? `Schedule for ${planDay(post.scheduled_date!)}` : "Schedule or post"}
            </Link>
          ) : post.auto?.busy ? (
            post.auto.day && <span className="ml-auto text-muted-foreground">Made on {planDay(post.auto.day)}</span>
          ) : (
            <span aria-hidden className="ml-auto font-semibold text-primary">{ACTION[state]}</span>
          )}
        </div>
      </div>
    </li>
  );
}

/** The posts of a plan: what each one is, when it goes out, and where it stands. Clicking one opens it. */
export function PlanPosts({ posts, today, canSchedule }: { posts: PlanPostCard[]; today: string; canSchedule: boolean }) {
  const [view, setView] = useState<"cards" | "month">("cards");
  if (posts.length === 0) return <p className="text-sm text-muted-foreground">No planned posts yet. Use Regenerate to create them.</p>;

  const weeks = grid(posts.map((p) => p.scheduled_date ?? "").filter(Boolean));
  const counts = ORDER.map((state) => ({ state, n: posts.filter((p) => p.view.state === state).length })).filter((c) => c.n > 0);
  const toggle = (v: "cards" | "month", label: string, Icon: typeof List) => (
    <button type="button" aria-pressed={view === v} onClick={() => setView(v)} className={clsx("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold", view === v ? "bg-primary text-ctaText" : "bg-fill-secondary text-foreground")}>
      <Icon className="h-3 w-3" /> {label}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{counts.map((c) => `${c.n} ${PLAN_POST_LABEL[c.state].toLowerCase()}`).join(" · ")}</p>
        {weeks.length > 0 && (
          <div className="flex gap-1.5">
            {toggle("cards", "List", List)}
            {toggle("month", "Month", LayoutGrid)}
          </div>
        )}
      </div>
      {view === "cards" || weeks.length === 0 ? (
        <ul className="arrive grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 1fr))" }}>
          {posts.map((p) => (
            <PostCard key={p.id} post={p} today={today} canSchedule={canSchedule} />
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>
            {weeks.map((week) => (
              <div key={week[0]} className="mt-1 grid grid-cols-7 gap-1">
                {week.map((day) => (
                  <div key={day} className="panel min-h-[88px] !p-1.5">
                    <div className="mb-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                      <CalendarDays className="h-2.5 w-2.5" /> {key(day).slice(5)}
                    </div>
                    {posts.filter((p) => p.scheduled_date === key(day)).map((p) => (
                      <Link
                        key={p.id}
                        href={p.view.href}
                        title={`${p.platform}: ${p.title} (${PLAN_POST_LABEL[p.view.state]})`}
                        className={clsx("mb-1 block rounded-md px-1.5 py-1 text-[11px] text-foreground", p.view.itemId ? "bg-primary/25 hover:bg-primary/40" : "border border-dashed border-border hover:bg-fill-secondary")}
                      >
                        <span className="block truncate">{p.title}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">{p.auto?.label ?? PLAN_POST_LABEL[p.view.state]}</span>
                      </Link>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
