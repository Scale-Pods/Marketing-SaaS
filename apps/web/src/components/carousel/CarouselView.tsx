"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Clapperboard, Pencil, RefreshCw } from "lucide-react";
import { PLATFORM_LIMITS } from "@growth-os/shared";
import type { Brand, CarouselJob, Strategy, TrendSignal } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { BackToPlan } from "@/components/journey/BackToPlan";
import type { PlannedPick } from "@/lib/planned-post";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { deleteCarouselAction, renderCarouselAction, startCarouselOutlineAction } from "@/app/(app)/carousel-studio/actions";
import { DeleteStudioItem } from "@/components/studio/DeleteStudioItem";
import { HistoryDrawer } from "@/components/history/HistoryDrawer";
import { carouselRows, CAROUSEL_STATUS } from "./CarouselHistory";
import { CarouselRenderPanel } from "./CarouselRenderPanel";
import { CarouselSetupForm } from "./CarouselSetupForm";
import { CarouselSlideEditor } from "./CarouselSlideEditor";

interface CarouselViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  carousels: CarouselJob[];
  signalsByBrand: Record<string, TrendSignal[]>;
  strategiesByBrand: Record<string, Strategy[]>;
  signedUrls: Record<string, string>;
  /** A carousel to open, and a planned post to start one from. */
  initialJobId: string | null;
  initialPlanned: PlannedPick | null;
  /** Owners and admins only. */
  canDelete: boolean;
}

export function CarouselView({ brands, defaultBrandId, carousels, signalsByBrand, strategiesByBrand, signedUrls, initialJobId, initialPlanned, canDelete }: CarouselViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const initialJob = carousels.find((c) => c.id === initialJobId);
  const [brandId, setBrandId] = useState(initialJob?.brand_id ?? initialPlanned?.brandId ?? defaultBrandId ?? brands[0]?.id ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(initialJob?.id ?? null);
  const [started, setStarted] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);

  const list = carousels.filter((c) => c.brand_id === brandId);
  const current = selectedId ? (list.find((c) => c.id === selectedId) ?? null) : null;
  const working = current?.status === "drafting" || current?.status === "rendering";
  const liveJobId = current ? (started[current.id] ?? (working ? current.job_id : null)) : null;

  const { finished } = useJob(liveJobId);
  const refreshed = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (liveJobId && finished && !refreshed.current.has(liveJobId)) {
      refreshed.current.add(liveJobId);
      router.refresh();
    }
  }, [liveJobId, finished, router]);

  // While rendering, look again every few seconds so the slide count moves.
  useEffect(() => {
    if (current?.status !== "rendering") return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [current?.status, router]);

  if (brands.length === 0) {
    return <EmptyState icon={<Clapperboard className="h-5 w-5" />} title="Create a brand first" hint="Carousel Studio uses your brand colours, logo and handle. Add a brand first." />;
  }

  const select = (id: string | null) => {
    setSelectedId(id);
    setEditing(false);
  };
  const jobStarted = (carouselId: string, jobId: string) => {
    setStarted((prev) => ({ ...prev, [carouselId]: jobId }));
    setEditing(false);
    router.refresh();
  };

  function retry(c: CarouselJob) {
    startTransition(async () => {
      if ((c.outline?.length ?? 0) > 0) {
        const res = await renderCarouselAction({ carouselJobId: c.id, exports: c.exports?.length ? c.exports : ["png", "pdf"] });
        if (!res.ok) notify(res.error.message, "error");
        else jobStarted(c.id, res.data.jobId);
        return;
      }
      const res = await startCarouselOutlineAction({ brandId: c.brand_id, topic: c.topic, platform: c.platform, also: c.versions.map((v) => v.platform), aspectRatio: c.aspect_ratio, slideCount: c.slide_count });
      if (!res.ok) notify(res.error.message, "error");
      else {
        select(res.data.carouselJobId);
        jobStarted(res.data.carouselJobId, res.data.jobId);
      }
    });
  }

  const busy = working || Boolean(liveJobId && !finished);
  const total = current?.progress?.total || current?.slide_count || 0;
  const done = current?.progress?.done ?? 0;
  const showEditor = current && !busy && (current.status === "draft_ready" || (editing && (current.status === "done" || current.status === "failed")));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackToPlan strategyId={current?.source_ref.strategy_id ?? initialPlanned?.strategyId} />
        <div className="ml-auto">
          <HistoryDrawer what="carousels" current={current?.id ?? null} rows={carouselRows(list, signedUrls)} onOpen={(id) => select(id)} />
        </div>
      </div>
      <CarouselSetupForm
        key={brandId}
        brands={brands}
        selectedBrandId={brandId}
        onBrandChange={(id) => {
          setBrandId(id);
          select(null);
        }}
        signals={signalsByBrand[brandId] ?? []}
        strategies={strategiesByBrand[brandId] ?? []}
        initialPlanned={initialPlanned}
        onOutlineStarted={(carouselId, jobId) => {
          select(carouselId);
          jobStarted(carouselId, jobId);
        }}
      />

      {list.length === 0 ? (
        <EmptyState icon={<Clapperboard className="h-6 w-6" />} title="No carousels yet" hint="Give it a topic above to draft your first outline." />
      ) : (
        <div>

          {!current ? (
            <EmptyState
              icon={<RefreshCw className="h-5 w-5" />}
              title={selectedId ? "Setting up your carousel…" : "Open an earlier carousel"}
              hint={selectedId ? "Your slides appear here as soon as they are drafted." : "Press “History” above to review one or see its slides."}
            />
          ) : (
            <div className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-foreground">{current.topic}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[current.platform, ...current.versions.map((v) => v.platform)].map((p) => PLATFORM_LIMITS[p].label).join(", ")} · {current.aspect_ratio} · {current.slide_count} slides
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={CAROUSEL_STATUS[current.status].tone}>{CAROUSEL_STATUS[current.status].label}</Badge>
                  {!busy && !editing && (current.status === "done" || current.status === "failed") && (current.outline?.length ?? 0) > 0 && (
                    <Button variant="ghost" onClick={() => setEditing(true)} className="min-h-[36px]">
                      <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit slides
                    </Button>
                  )}
                  {canDelete && !busy && (
                    <DeleteStudioItem
                      key={current.id}
                      what="carousel"
                      saved={Boolean(current.content_item_id)}
                      run={() => deleteCarouselAction({ carouselJobId: current.id })}
                      onDeleted={() => {
                        select(null);
                        router.refresh();
                      }}
                    />
                  )}
                </div>
              </div>

              {current.status === "rendering" && total > 0 && (
                <Card className="flex flex-col items-center gap-3 p-6 text-center">
                  <p className="text-sm text-foreground">
                    {done}/{total} slides done
                  </p>
                  {current.progress?.stage && <p className="text-xs font-medium text-primary">{current.progress.stage === "pdf" ? "Putting the PDF together" : "Drawing and animating the slides"}</p>}
                  <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-fill-tertiary" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Slides rendered">
                    <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.round((done / total) * 100)}%` }} />
                  </div>
                  <p className="text-xs text-muted-foreground">You can leave this page: it keeps rendering.</p>
                </Card>
              )}

              {/* While rendering, the slide count above says more than the job bar would. */}
              {liveJobId && !finished && !(current.status === "rendering" && total > 0) && <JobProgress jobId={liveJobId} label={current.status === "drafting" ? ((current.outline?.length ?? 0) > 0 ? "Changing the words" : "Drafting your slides") : "Rendering your carousel"} />}

              {current.status === "failed" && !busy && (
                <div role="alert" className="panel flex flex-col justify-between gap-3 !bg-destructive/10 p-4 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-2.5 text-sm text-destructive">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{current.error_message ?? "Something went wrong. Please try again."}</span>
                  </div>
                  <Button onClick={() => retry(current)} loading={isPending} className="min-h-[40px] shrink-0">
                    <RefreshCw className="mr-1.5 h-4 w-4" /> Try again
                  </Button>
                </div>
              )}

              {showEditor && (
                <CarouselSlideEditor
                  key={current.updated_at}
                  carousel={current}
                  onSaved={() => router.refresh()}
                  onRenderStarted={(jobId) => jobStarted(current.id, jobId)}
                />
              )}

              {!busy && !editing && current.status === "done" && (
                <CarouselRenderPanel key={current.updated_at} carousel={current} signedUrls={signedUrls} onRenderStarted={(jobId) => jobStarted(current.id, jobId)} onSaved={() => router.refresh()} />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
