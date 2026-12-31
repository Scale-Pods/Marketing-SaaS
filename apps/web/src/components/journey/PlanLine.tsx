import Link from "next/link";
import { CalendarDays } from "lucide-react";
import type { PlanPlace } from "@/lib/plan-places";
import { planDay } from "@/lib/plan-day";

/** On a post made for a plan: which one it is, the planned day, and the way back to the plan. */
export function PlanLine({ place, className = "" }: { place: PlanPlace | null; className?: string }) {
  if (!place) return null;
  return (
    <p className={`flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground ${className}`}>
      <CalendarDays className="h-3.5 w-3.5 shrink-0" />
      <Link href={`/strategy/${place.strategyId}`} className="font-semibold text-primary hover:underline">
        Post {place.number} of {place.total} in your plan
      </Link>
      <span>{place.day ? `Planned for ${planDay(place.day)}` : "Planned for any day"}</span>
    </p>
  );
}
