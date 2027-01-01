"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";
import type { NextStep } from "@growth-os/shared";

/** Create or a studio that is open on a post: making it is the step, so a button would only lead away. */
const making = (path: string, query: URLSearchParams) => ["/create", "/studio", "/carousel-studio", "/video-studio"].includes(path) && ["planned", "job", "draft"].some((k) => query.has(k));

/** The words and the button of the next step. On the page the step leads to, only the words: a button there would do nothing. */
export function JourneyNext({ next }: { next: NextStep | null }) {
  const path = usePathname();
  const search = useSearchParams();
  const query = search.toString();
  // Writing or scheduling a post is part of Publishing: a button there would lead away from it.
  const at = path === "/publishing/new" ? "/publishing" : path;
  const here = next !== null && ((next.step === "create" && making(path, search)) || next.href === (next.href.includes("?") ? `${path}?${query}` : at));
  return (
    <div className="mt-3 flex min-h-[36px] flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">
        {next ? (
          <>
            <span className="font-semibold text-foreground">
              {here ? "Now" : "Next"}: {next.title}.
            </span>{" "}
            {next.text}
          </>
        ) : (
          "Nothing needs you right now."
        )}
      </p>
      {next && !here && (
        <Link href={next.href} className="btn-primary inline-flex min-h-[36px] shrink-0 items-center gap-1.5 !px-4 !py-1.5 text-xs">
          {next.label} <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}
