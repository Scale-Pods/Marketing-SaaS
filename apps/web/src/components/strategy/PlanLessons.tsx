import Link from "next/link";
import { GraduationCap, TrendingDown, TrendingUp } from "lucide-react";
import { learnedNothing, type PlanLearned } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { planDay } from "@/lib/plan-day";

/** The past posts this plan learned from, by name, and what it does because of them. */
export function PlanLessons({ learned }: { learned: PlanLearned }) {
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-foreground">What it learned</h3>
          {learned.lessons.length > 0 && <p className="text-xs text-muted-foreground">From your last {learned.posts} posts with results, each compared with what is usual on its own network. A few posts are a hint, not proof.</p>}
        </div>
        <GraduationCap className="h-4 w-4 shrink-0 text-primary" />
      </div>
      {learned.lessons.length === 0 ? (
        <p className="text-sm text-muted-foreground">{learnedNothing(learned)}</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {learned.lessons.map((l) => (
            <li key={l.postId} className="panel space-y-2 !p-3.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span className={`inline-flex items-center gap-1 font-semibold ${l.verdict === "well" ? "text-primary" : "text-destructive"}`}>
                  {l.verdict === "well" ? <TrendingUp className="h-3.5 w-3.5" aria-hidden /> : <TrendingDown className="h-3.5 w-3.5" aria-hidden />}
                  {l.verdict === "well" ? "Better than usual" : "Worse than usual"}
                </span>
                <PlatformBadge platform={l.platform} size="sm" />
                {l.publishedAt && <span>{planDay(l.publishedAt.slice(0, 10))}</span>}
              </div>
              <p className="break-words text-sm font-medium text-foreground">
                {l.itemId ? (
                  <Link href={`/review?item=${l.itemId}`} className="hover:underline">
                    {l.title}
                  </Link>
                ) : (
                  l.title
                )}
              </p>
              {l.lesson && <p className="text-xs text-muted-foreground">{l.lesson}</p>}
              {l.change && (
                <p className="text-xs text-foreground">
                  <span className="font-semibold">In this plan:</span> {l.change}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
