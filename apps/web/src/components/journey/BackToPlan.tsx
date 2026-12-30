import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** From a post made for a plan, the way back to that plan. */
export function BackToPlan({ strategyId }: { strategyId: string | undefined }) {
  if (!strategyId) return null;
  return (
    <Link href={`/strategy/${strategyId}`} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary hover:underline">
      <ArrowLeft className="h-3.5 w-3.5" /> Back to the plan
    </Link>
  );
}
