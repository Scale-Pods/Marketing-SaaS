"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import { PodLoader } from "@/components/ui/PodLoader";
import { skeletonShown } from "@/lib/client/route-loading";

type Shape = "dashboard" | "gallery" | "list" | "calendar" | "board" | "charts" | "form" | "detail";

/** The first match wins, so the longer addresses come first. */
const SHAPES: [RegExp, Shape][] = [
  [/^\/dashboard/, "dashboard"],
  [/^\/(blog\/.+|publishing\/new|strategy\/.+|trend-alerts\/.+|clients\/new)/, "detail"],
  [/^\/calendar/, "calendar"],
  [/^\/board/, "board"],
  [/^\/(analytics|intelligence|settings\/(billing|platform))/, "charts"],
  [/^\/(studio|carousel-studio|video-studio|review|blog|content)/, "gallery"],
  [/^\/(clients|settings|manual)(\/|$)/, "form"],
];

const shapeFor = (path: string): Shape => SHAPES.find(([re]) => re.test(path))?.[1] ?? "list";

const times = (n: number) => Array.from({ length: n }, (_, i) => i);

function Bar({ className, i = 0 }: { className: string; i?: number }) {
  return <div className={clsx("skeleton", className)} style={i ? { animationDelay: `${i * 90}ms` } : undefined} />;
}

function Tiles() {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {times(4).map((i) => (
        <div key={i} className="card space-y-3 p-5">
          <Bar i={i} className="h-3 w-24" />
          <Bar i={i} className="h-8 w-16" />
        </div>
      ))}
    </div>
  );
}

function Rows({ count }: { count: number }) {
  return (
    <div className="card divide-y divide-border/40 p-2">
      {times(count).map((i) => (
        <div key={i} className="flex items-center gap-4 p-4">
          <Bar i={i} className="h-10 w-10 shrink-0 !rounded-full" />
          <div className="flex-1 space-y-2">
            <Bar i={i} className={clsx("h-3", i % 3 === 0 ? "w-2/5" : i % 3 === 1 ? "w-3/5" : "w-1/2")} />
            <Bar i={i} className="h-2.5 w-4/5" />
          </div>
          <Bar i={i} className="hidden h-7 w-20 sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Uneven on purpose, so it reads as a chart. */
const HEIGHTS = [38, 62, 45, 78, 54, 88, 66, 72, 48, 92, 70, 58];

function Chart() {
  return (
    <div className="card space-y-5 p-6">
      <Bar className="h-4 w-40" />
      <div className="flex h-52 items-end gap-2 sm:gap-3">
        {HEIGHTS.map((h, i) => (
          <div key={i} className="skeleton skeleton-grow flex-1" style={{ height: `${h}%`, "--n": i } as React.CSSProperties} />
        ))}
      </div>
    </div>
  );
}

function Body({ shape }: { shape: Shape }) {
  switch (shape) {
    case "dashboard":
      return (
        <>
          <Tiles />
          <div className="card grid grid-cols-7 gap-3 p-5">
            {times(7).map((i) => (
              <div key={i} className="space-y-3">
                <Bar i={i} className="h-3 w-8" />
                <Bar i={i} className="h-20 w-full" />
              </div>
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Rows count={3} />
            <Rows count={3} />
          </div>
        </>
      );
    case "gallery":
      return (
        <>
          <div className="flex gap-3">
            <Bar className="h-10 flex-1 sm:max-w-xs" />
            <Bar i={1} className="h-10 w-28" />
            <Bar i={2} className="hidden h-10 w-28 sm:block" />
          </div>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {times(6).map((i) => (
              <div key={i} className="card space-y-4 p-4">
                <Bar i={i} className="aspect-video w-full" />
                <Bar i={i} className="h-4 w-3/4" />
                <Bar i={i} className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        </>
      );
    case "calendar":
      return (
        <div className="card grid grid-cols-7 gap-2 p-4">
          {times(35).map((i) => (
            <Bar key={i} i={i % 7} className="h-20 md:h-24" />
          ))}
        </div>
      );
    case "board":
      return (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[3, 2, 4, 1].map((cards, c) => (
            <div key={c} className="card space-y-3 p-4">
              <Bar i={c} className="h-4 w-24" />
              {times(cards).map((i) => (
                <Bar key={i} i={c + i} className="h-24 w-full" />
              ))}
            </div>
          ))}
        </div>
      );
    case "charts":
      return (
        <>
          <Tiles />
          <Chart />
          <Rows count={3} />
        </>
      );
    case "form":
      return (
        <>
          <div className="flex gap-3 overflow-hidden">
            {times(5).map((i) => (
              <Bar key={i} i={i} className="h-9 w-24 shrink-0" />
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            {times(4).map((c) => (
              <div key={c} className="card space-y-4 p-6">
                <Bar i={c} className="h-4 w-36" />
                <Bar i={c} className="h-10 w-full" />
                <Bar i={c} className="h-10 w-full" />
              </div>
            ))}
          </div>
        </>
      );
    case "detail":
      return (
        <div className="grid gap-6 lg:grid-cols-[1.7fr_1fr]">
          <div className="card space-y-4 p-6">
            <Bar className="h-6 w-2/3" />
            {times(7).map((i) => (
              <Bar key={i} i={i} className={clsx("h-3", i % 3 === 2 ? "w-3/5" : "w-full")} />
            ))}
            <Bar className="h-40 w-full" />
          </div>
          <div className="card space-y-4 p-6">
            {times(5).map((i) => (
              <Bar key={i} i={i} className="h-10 w-full" />
            ))}
          </div>
        </div>
      );
    default:
      return (
        <>
          <div className="flex gap-3">
            <Bar className="h-10 flex-1 sm:max-w-xs" />
            <Bar i={1} className="h-10 w-28" />
          </div>
          <Rows count={6} />
        </>
      );
  }
}

/** What the content area shows while a screen loads: grey blocks in the shape of that screen, with the logo turning over them. */
export function PageSkeleton() {
  const shape = shapeFor(usePathname());
  useEffect(skeletonShown, []);

  return (
    <div role="status" aria-label="Loading" className="page-skeleton relative">
      <div aria-hidden="true" className="space-y-8">
        <div className="space-y-3">
          <Bar className="h-8 w-64 max-w-full" />
          <Bar className="h-3.5 w-96 max-w-full" />
        </div>
        <Body shape={shape} />
      </div>
      <div className="page-skeleton-pod pointer-events-none absolute inset-x-0 top-[26vh] z-10 flex justify-center">
        <div className="glass flex h-24 w-24 items-center justify-center rounded-full">
          <PodLoader />
        </div>
      </div>
    </div>
  );
}
