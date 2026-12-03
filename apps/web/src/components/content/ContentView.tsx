"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Factory } from "lucide-react";
import type { ModelInfo } from "@growth-os/ai";
import type { Brand, StudioJob } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  ContentLibrary,
  type ContentLibraryItem,
} from "./ContentLibrary";
import { MakeThisWeekPanel } from "./MakeThisWeekPanel";

interface ContentViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  items: ContentLibraryItem[];
  approvedBrandIds: string[];
  batchJobs: StudioJob[];
  signedUrls: Record<string, string>;
  approvalRequired: boolean;
  models: ModelInfo[];
  defaultModel: string;
}

export function ContentView({
  brands,
  defaultBrandId,
  items,
  approvedBrandIds,
  batchJobs,
  signedUrls,
  approvalRequired,
  models,
  defaultModel,
}: ContentViewProps) {
  const router = useRouter();
  const [selectedBrandId, setSelectedBrandId] = useState<string>(
    defaultBrandId ?? brands[0]?.id ?? "",
  );
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);

  const brandItems = useMemo(
    () => items.filter((i) => i.brand_id === selectedBrandId),
    [items, selectedBrandId],
  );

  const brandBatchJobs = useMemo(
    () => batchJobs.filter((j) => j.brand_id === selectedBrandId),
    [batchJobs, selectedBrandId],
  );

  const hasWorkingBatch = useMemo(() => {
    const targetJobs = activeBatchId
      ? brandBatchJobs.filter((j) => j.batch_id === activeBatchId)
      : brandBatchJobs;
    return targetJobs.some(
      (j) => j.status === "drafting" || j.status === "generating",
    );
  }, [brandBatchJobs, activeBatchId]);

  useEffect(() => {
    if (!hasWorkingBatch) return;
    const timer = setInterval(() => {
      router.refresh();
    }, 4000);
    return () => clearInterval(timer);
  }, [hasWorkingBatch, router]);

  if (brands.length === 0) {
    return (
      <EmptyState
        icon={<Factory className="h-5 w-5" />}
        title="Create a brand first"
        hint="Content items belong to a brand. Add a brand in settings, then come back to view or generate posts."
      />
    );
  }

  return (
    <div className="space-y-6">
      {brands.length > 1 && (
        <Card className="p-4 sm:max-w-xs">
          <div className="space-y-1.5">
            <label
              htmlFor="content-brand"
              className="text-xs font-semibold text-foreground"
            >
              Brand
            </label>
            <select
              id="content-brand"
              value={selectedBrandId}
              onChange={(e) => {
                setSelectedBrandId(e.target.value);
                setActiveBatchId(null);
              }}
              className="min-h-[40px] w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </Card>
      )}

      <ContentLibrary items={brandItems} signedUrls={signedUrls} approvalRequired={approvalRequired} />

      <MakeThisWeekPanel
        brandId={selectedBrandId}
        hasApprovedStrategy={approvedBrandIds.includes(selectedBrandId)}
        models={models}
        defaultModel={defaultModel}
        batchJobs={
          activeBatchId
            ? brandBatchJobs.filter((j) => j.batch_id === activeBatchId)
            : brandBatchJobs
        }
        onBatchStarted={(batchId) => {
          setActiveBatchId(batchId);
          router.refresh();
        }}
      />
    </div>
  );
}
