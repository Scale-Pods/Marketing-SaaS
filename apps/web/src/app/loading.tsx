import { PodLoader } from "@/components/ui/PodLoader";

/** The very first load, before there is a menu to show: the logo builds itself. */
export default function Loading() {
  return (
    <div className="splash fixed inset-0 flex flex-col items-center justify-center gap-7" role="status" aria-label="Loading">
      <PodLoader intro className="h-28 w-28" />
      <p aria-hidden="true" className="splash-text text-sm text-muted-foreground">
        Getting things <span className="accent-serif text-lg">ready</span>
      </p>
    </div>
  );
}
