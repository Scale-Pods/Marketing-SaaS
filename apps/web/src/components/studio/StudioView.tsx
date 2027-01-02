"use client";

import { creditsText } from "@growth-os/shared";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, Wand2 } from "lucide-react";
import type { ModelInfo } from "@growth-os/ai";
import type { Brand, Strategy, StudioJob, TrendSignal } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { BackToPlan } from "@/components/journey/BackToPlan";
import type { PlannedPick } from "@/lib/planned-post";
import type { SavedLook } from "./LookCard";
import { HistoryDrawer } from "@/components/history/HistoryDrawer";
import { studioRows } from "./StudioHistory";
import { StudioJobPanel } from "./StudioJobPanel";
import { StudioSetupForm } from "./StudioSetupForm";

interface StudioViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  initialJobId?: string | null;
  /** A trend chosen on the Trends screen: the form opens with it selected. */
  initialSignalId?: string | null;
  initialSignalBrandId?: string | null;
  /** A planned post picked on the Strategy screen. */
  initialPlanned?: PlannedPick | null;
  studioJobs: StudioJob[];
  signalsByBrand: Record<string, TrendSignal[]>;
  strategiesByBrand: Record<string, Strategy[]>;
  signedUrls: Record<string, string>;
  models: ModelInfo[];
  defaultModel: string;
  /** By model, then shape: the credits for one picture, two pictures, and so on. */
  modelCredits: Record<string, Record<string, number[]> | null>;
  savedLooks: SavedLook[];
  /** May save a look for the workspace, or delete one. */
  canManageLooks: boolean;
}

export function StudioView({
  brands,
  defaultBrandId,
  initialJobId,
  initialSignalId,
  initialSignalBrandId,
  initialPlanned,
  studioJobs,
  signalsByBrand,
  strategiesByBrand,
  signedUrls,
  models,
  defaultModel,
  modelCredits,
  savedLooks,
  canManageLooks,
}: StudioViewProps) {
  const router = useRouter();
  const initialJob = initialJobId ? (studioJobs.find((j) => j.id === initialJobId) ?? null) : null;
  const [brandId, setBrandId] = useState(initialJob?.brand_id ?? initialPlanned?.brandId ?? initialSignalBrandId ?? defaultBrandId ?? brands[0]?.id ?? "");
  /** The post being worked on in place of the form; and one opened over the page from Recent. */
  const [activeId, setActiveId] = useState<string | null>(initialJob?.id ?? null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [started, setStarted] = useState<Record<string, string>>({});

  if (brands.length === 0) {
    return <EmptyState icon={<Wand2 className="h-5 w-5" />} title="Create a brand first" hint="AI Studio uses your brand voice and kit. Add a brand, then come back to create posts." />;
  }

  const brandJobs = studioJobs.filter((j) => j.brand_id === brandId);
  const active = activeId ? (studioJobs.find((j) => j.id === activeId) ?? null) : null;
  const viewing = viewingId ? (studioJobs.find((j) => j.id === viewingId) ?? null) : null;
  const onStarted = (studioJobId: string, jobId: string) => setStarted((prev) => ({ ...prev, [studioJobId]: jobId }));

  const panel = (job: StudioJob, replace: (id: string) => void) => (
    <StudioJobPanel
      key={job.id}
      studioJob={job}
      signedUrls={signedUrls}
      savedLooks={savedLooks}
      canSaveLook={canManageLooks}
      startedJobId={started[job.id] ?? null}
      onStarted={onStarted}
      onReplaced={(id, jobId) => {
        onStarted(id, jobId);
        replace(id);
      }}
    />
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-end gap-2">
        <HistoryDrawer what="posts" current={viewingId ?? activeId} rows={studioRows(brandJobs, signedUrls, models)} onOpen={setViewingId} />
        {activeId && (
          <Button variant="ghost" onClick={() => setActiveId(null)} className="min-h-[40px]">
            <Sparkles className="mr-1.5 h-4 w-4" /> New post
          </Button>
        )}
      </div>

      {active ? (
        panel(active, setActiveId)
      ) : activeId ? (
        <p className="card p-6 text-center text-sm text-muted-foreground">Setting up your post…</p>
      ) : (
        <>
          <BackToPlan strategyId={initialPlanned?.strategyId} />
          <StudioSetupForm
            key={brandId}
            brands={brands}
            selectedBrandId={brandId}
            onBrandChange={setBrandId}
            signals={signalsByBrand[brandId] ?? []}
            initialSignalId={initialSignalId ?? null}
            initialPlanned={initialPlanned ?? null}
            strategies={strategiesByBrand[brandId] ?? []}
            models={models}
            defaultModel={defaultModel}
            modelCredits={modelCredits}
            savedLooks={savedLooks}
            canManageLooks={canManageLooks}
            onLooksChanged={() => router.refresh()}
            onBriefStarted={(studioJobId, jobId) => {
              onStarted(studioJobId, jobId);
              setActiveId(studioJobId);
              router.refresh();
            }}
          />
        </>
      )}

      <Modal open={Boolean(viewing)} onClose={() => setViewingId(null)} title={viewing?.topic.slice(0, 80) || "Studio post"} size="xl">
        {viewing && (
          <div className="space-y-4">
            <dl className="panel grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 !p-3 text-xs">
              <dt className="text-muted-foreground">Created</dt>
              <dd className="text-foreground">{new Date(viewing.created_at).toLocaleString()}</dd>
              <dt className="text-muted-foreground">Model</dt>
              <dd className="text-foreground">{models.find((m) => m.id === viewing.model)?.label ?? viewing.model}</dd>
              <dt className="text-muted-foreground">{viewing.post_type === "carousel" ? "Slides" : "Options"}</dt>
              <dd className="text-foreground">{viewing.post_type === "carousel" ? (viewing.slides?.length || viewing.slide_count) : viewing.variant_count}</dd>
              <dt className="text-muted-foreground">Spent</dt>
              <dd className="text-foreground">{viewing.cost_credits > 0 ? creditsText(viewing.cost_credits) : "Nothing yet"}</dd>
            </dl>
            {panel(viewing, setViewingId)}
          </div>
        )}
      </Modal>
    </div>
  );
}
