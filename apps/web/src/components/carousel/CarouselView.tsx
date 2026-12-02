"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Clapperboard, Plus, RefreshCw } from "lucide-react";
import type {
  Brand,
  CarouselJob,
  Strategy,
  TrendSignal,
} from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import {
  renderCarouselAction,
  startCarouselOutlineAction,
} from "@/app/carousel-studio/actions";
import { CarouselSetupForm } from "./CarouselSetupForm";
import { CarouselSlideEditor } from "./CarouselSlideEditor";
import { CarouselRenderPanel } from "./CarouselRenderPanel";
import { CarouselHistory } from "./CarouselHistory";

interface CarouselViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  carousels: CarouselJob[];
  signalsByBrand: Record<string, TrendSignal[]>;
  strategiesByBrand: Record<string, Strategy[]>;
  signedUrls: Record<string, string>;
}

export function CarouselView({
  brands,
  defaultBrandId,
  carousels,
  signalsByBrand,
  strategiesByBrand,
  signedUrls,
}: CarouselViewProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [selectedCarouselId, setSelectedCarouselId] = useState<string | null>(
    null,
  );
  const [activeJobByCarousel, setActiveJobByCarousel] = useState<
    Record<string, string>
  >({});

  const brandCarousels = useMemo(
    () =>
      carousels
        .filter((c) => c.brand_id === selectedBrandId)
        .slice(0, 20),
    [carousels, selectedBrandId],
  );

  const activeCarousel = useMemo(() => {
    if (!selectedCarouselId) return null;
    return brandCarousels.find((c) => c.id === selectedCarouselId) ?? null;
  }, [brandCarousels, selectedCarouselId]);

  const liveJobId = activeCarousel
    ? activeJobByCarousel[activeCarousel.id] ??
      (activeCarousel.status === "drafting" ||
      activeCarousel.status === "rendering"
        ? activeCarousel.job_id
        : null)
    : null;

  const { finished } = useJob(liveJobId);
  const refreshedJobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (liveJobId && finished && !refreshedJobsRef.current.has(liveJobId)) {
      refreshedJobsRef.current.add(liveJobId);
      router.refresh();
    }
  }, [liveJobId, finished, router]);

  // Poll gently while rendering so slide progress updates cleanly.
  useEffect(() => {
    if (activeCarousel?.status !== "rendering") return;
    const timer = setInterval(() => {
      router.refresh();
    }, 4000);
    return () => clearInterval(timer);
  }, [activeCarousel?.status, router]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Clapperboard className="h-5 w-5" />}
        title="Create a brand first"
        hint="Carousel Studio uses your brand colours, logo, and handle. Add a brand in settings first."
      />
    );
  }

  const isWorking =
    activeCarousel?.status === "drafting" ||
    activeCarousel?.status === "rendering";

  const activeStep =
    !activeCarousel || activeCarousel.status === "drafting"
      ? 1
      : activeCarousel.status === "draft_ready"
        ? 2
        : 3;

  function handleRetryFailed(c: CarouselJob) {
    startTransition(async () => {
      const hasOutline = (c.outline?.length ?? 0) > 0;
      if (hasOutline) {
        const res = await renderCarouselAction({
          carouselJobId: c.id,
          exports: c.exports?.length ? c.exports : ["png", "pdf"],
        });
        if (!res.ok) {
          notify(res.error.message, "error");
          return;
        }
        setActiveJobByCarousel((prev) => ({ ...prev, [c.id]: res.data.jobId }));
        notify("Retrying render…", "success");
        router.refresh();
      } else {
        const res = await startCarouselOutlineAction({
          brandId: c.brand_id,
          topic: c.topic,
          platform: c.platform,
          aspectRatio: c.aspect_ratio,
          slideCount: c.slide_count,
        });
        if (!res.ok) {
          notify(res.error.message, "error");
          return;
        }
        setSelectedCarouselId(res.data.carouselJobId);
        setActiveJobByCarousel((prev) => ({
          ...prev,
          [res.data.carouselJobId]: res.data.jobId,
        }));
        notify("Retrying outline…", "success");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-gradient-to-r from-card via-card to-primary/5 p-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2 sm:gap-4" aria-label="Carousel workflow steps">
          {[
            { num: 1, label: "Set up" },
            { num: 2, label: "Edit slides" },
            { num: 3, label: "Render & export" },
          ].map((s) => {
            const current = activeStep === s.num;
            const done = activeStep > s.num;
            return (
              <div key={s.num} className="flex items-center gap-2 text-xs sm:text-sm">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                    current
                      ? "bg-primary text-ctaText shadow-sm"
                      : done
                        ? "border border-primary/40 bg-primary/15 text-primary"
                        : "border border-border bg-fill-tertiary text-muted-foreground"
                  }`}
                >
                  {s.num}
                </span>
                <span
                  className={
                    current
                      ? "font-semibold text-foreground"
                      : done
                        ? "font-medium text-primary"
                        : "text-muted-foreground"
                  }
                >
                  {s.label}
                </span>
              </div>
            );
          })}
        </div>

        {activeCarousel && (
          <Button
            variant="ghost"
            onClick={() => setSelectedCarouselId(null)}
            className="min-h-[40px]"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            New carousel
          </Button>
        )}
      </div>

      {!activeCarousel && (
        <CarouselSetupForm
          brands={brands}
          selectedBrandId={selectedBrandId}
          onBrandChange={(id) => {
            setSelectedBrandId(id);
            setSelectedCarouselId(null);
          }}
          signals={signalsByBrand[selectedBrandId] ?? []}
          strategies={strategiesByBrand[selectedBrandId] ?? []}
          onOutlineStarted={(carouselJobId, jobId) => {
            setSelectedCarouselId(carouselJobId);
            setActiveJobByCarousel((prev) => ({
              ...prev,
              [carouselJobId]: jobId,
            }));
            router.refresh();
          }}
        />
      )}

      {liveJobId && (
        <JobProgress
          jobId={liveJobId}
          label={
            activeCarousel?.status === "drafting"
              ? "Writing carousel slides"
              : "Rendering carousel"
          }
        />
      )}

      {activeCarousel?.status === "failed" && (
        <div
          role="alert"
          className="flex flex-col justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div>
              <p className="font-semibold">Carousel job failed</p>
              <p className="mt-0.5 text-xs">
                {activeCarousel.error_message ??
                  "Something went wrong. Please try again."}
              </p>
            </div>
          </div>

          <Button
            onClick={() => handleRetryFailed(activeCarousel)}
            loading={isPending}
            className="min-h-[40px] flex-shrink-0"
          >
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Try again
          </Button>
        </div>
      )}

      {activeCarousel?.status === "draft_ready" && (
        <CarouselSlideEditor
          carousel={activeCarousel}
          disabled={isWorking}
          onSaved={() => router.refresh()}
        />
      )}

      {(activeCarousel?.status === "draft_ready" ||
        activeCarousel?.status === "rendering" ||
        activeCarousel?.status === "done") && (
        <CarouselRenderPanel
          carousel={activeCarousel}
          signedUrls={signedUrls}
          disabled={isWorking}
          onRenderStarted={(jobId) => {
            setActiveJobByCarousel((prev) => ({
              ...prev,
              [activeCarousel.id]: jobId,
            }));
            router.refresh();
          }}
          onSavedToContent={() => router.refresh()}
        />
      )}

      <CarouselHistory
        carousels={brandCarousels}
        selectedId={activeCarousel?.id ?? null}
        signedUrls={signedUrls}
        onSelect={(c) => {
          setSelectedBrandId(c.brand_id);
          setSelectedCarouselId(c.id);
        }}
      />
    </div>
  );
}
