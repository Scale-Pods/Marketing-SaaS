"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Film, Lock, Plus } from "lucide-react";
import { ENGINE_LABEL, creditsText, getVideoType } from "@growth-os/shared";
import type { Brand, Strategy, TrendSignal, VideoJob } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { BackToPlan } from "@/components/journey/BackToPlan";
import { HistoryDrawer } from "@/components/history/HistoryDrawer";
import { pickPlanned, type PlannedPick } from "@/lib/planned-post";
import { JobProgress } from "@/components/JobProgress";
import { useJob } from "@/lib/use-job";
import { NewVideoModal, type CarouselChoice } from "./NewVideoModal";
import { DeleteStudioItem } from "@/components/studio/DeleteStudioItem";
import { deleteVideoAction } from "@/app/(app)/video-studio/actions";
import { VideoWorkPanel, type VideoAccess } from "./VideoWorkPanel";

interface VideoStudioViewProps {
  brands: Brand[];
  defaultBrandId: string | null;
  videos: VideoJob[];
  carousels: CarouselChoice[];
  signals: TrendSignal[];
  strategies: Strategy[];
  signedUrls: Record<string, string>;
  access: VideoAccess;
  /** A video to open, and a planned post to start one from. */
  initialJobId: string | null;
  initialPlanned: PlannedPick | null;
  /** Owners and admins only. */
  canDelete: boolean;
}

const STATUS: Record<VideoJob["status"], { label: string; tone: BadgeTone }> = {
  drafting: { label: "Writing", tone: "blue" },
  draft_ready: { label: "Draft", tone: "grey" },
  generating: { label: "Making", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "orange" },
};

const isWorking = (v: VideoJob) => v.status === "drafting" || v.status === "generating";

export function VideoStudioView({ brands, defaultBrandId, videos, carousels, signals, strategies, signedUrls, access, initialJobId, initialPlanned, canDelete }: VideoStudioViewProps) {
  const router = useRouter();
  const initialJob = videos.find((v) => v.id === initialJobId);
  const [brandId, setBrandId] = useState(initialJob?.brand_id ?? initialPlanned?.brandId ?? defaultBrandId ?? brands[0]?.id ?? "");
  const [openId, setOpenId] = useState<string | null>(initialJob?.id ?? null);
  const [creating, setCreating] = useState(initialPlanned !== null && access !== "view");

  const brandVideos = videos.filter((v) => v.brand_id === brandId);
  const open = openId ? (videos.find((v) => v.id === openId) ?? null) : null;
  const anyWorking = brandVideos.some(isWorking) || Boolean(openId && !open);

  const liveJobId = open && isWorking(open) ? open.job_id : null;
  const { finished } = useJob(liveJobId);
  const refreshed = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (liveJobId && finished && !refreshed.current.has(liveJobId)) {
      refreshed.current.add(liveJobId);
      router.refresh();
    }
  }, [liveJobId, finished, router]);
  // Gentle polling while anything is being made, so the tiles and shot progress stay right.
  useEffect(() => {
    if (!anyWorking) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [anyWorking, router]);

  if (brands.length === 0) {
    return <EmptyState icon={<Film className="h-5 w-5" />} title="Create a brand first" hint="Video Studio uses your brand colours, logo and name. Add a brand first." />;
  }

  const newButton = (
    <Button onClick={() => setCreating(true)} disabled={access === "view"} className="min-h-[40px]">
      <Plus className="mr-1.5 h-4 w-4" /> New video
    </Button>
  );
  const type = open ? getVideoType(open.video_type) : null;

  return (
    <div className="space-y-4">
      <BackToPlan strategyId={initialPlanned?.strategyId} />
      {access === "view" && (
        <p role="status" className="panel flex items-center gap-2 !p-3 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5" /> You can look at videos here. Making one needs Edit or Full access to Video Studio.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {brands.length > 1 && (
            <select aria-label="Brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} className="input !min-h-[36px] !w-auto !py-1 text-xs">
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <HistoryDrawer
            what="videos"
            current={openId}
            rows={brandVideos.map((v) => ({
              id: v.id,
              title: v.topic,
              at: v.created_at,
              status: STATUS[v.status],
              note: [v.mode === "motion" ? "Moving slides" : "AI footage", v.cost_usd > 0 ? creditsText(v.cost_credits) : null].filter(Boolean).join(" · "),
              thumb: v.outputs.thumb_path ? (signedUrls[v.outputs.thumb_path] ?? null) : null,
            }))}
            onOpen={setOpenId}
          />
          {brandVideos.length > 0 && newButton}
        </div>
      </div>

      {brandVideos.length === 0 ? (
        <EmptyState icon={<Film className="h-6 w-6" />} title="No videos yet" hint="Choose New video to draft your first storyboard. Every shot and its price is shown before anything paid is made." action={newButton} />
      ) : (
        <EmptyState icon={<Film className="h-6 w-6" />} title="Make a video, or open an earlier one" hint="Choose “New video” to start one, or press “History” above for those you made before." />
      )}

      {creating && (
        <NewVideoModal
          brands={brands}
          defaultBrandId={brandId}
          carousels={carousels}
          signals={signals}
          strategies={strategies}
          access={access}
          initialPlanned={initialPlanned}
          onClose={() => setCreating(false)}
          onStarted={(id, forBrand) => {
            setCreating(false);
            setBrandId(forBrand);
            setOpenId(id);
            router.refresh();
          }}
        />
      )}

      <Modal open={Boolean(openId)} onClose={() => setOpenId(null)} title={open?.topic.slice(0, 80) ?? "Setting up your video…"} size="2xl">
        {open ? (
          <div className="space-y-4">
            <BackToPlan strategyId={pickPlanned(strategies, open.plan_post_id)?.strategyId} />
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge tone={STATUS[open.status].tone}>{STATUS[open.status].label}</Badge>
              {[open.platform, ...open.versions.map((v) => v.platform)].map((p) => (
                <PlatformBadge key={p} platform={p} />
              ))}
              <span>
                {open.aspect_ratio} · {open.mode === "motion" ? "Motion graphics" : "AI video clips"}
                {open.engine ? ` · ${ENGINE_LABEL[open.engine]} ${open.resolution ?? ""}` : ""}
                {type && open.mode === "clips" ? ` · ${type.label}` : ""}
              </span>
              {canDelete && !isWorking(open) && (
                <span className="ml-auto">
                  <DeleteStudioItem
                    what="video"
                    saved={Boolean(open.content_item_id)}
                    run={() => deleteVideoAction({ videoJobId: open.id })}
                    onDeleted={() => {
                      setOpenId(null);
                      router.refresh();
                    }}
                  />
                </span>
              )}
            </div>
            {liveJobId && <JobProgress jobId={liveJobId} label={open.status === "drafting" ? "Writing the storyboard" : open.mode === "motion" ? "Making the motion video" : "Making the video"} />}
            <VideoWorkPanel video={open} signedUrls={signedUrls} access={access} onChanged={() => router.refresh()} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">It appears here in a moment.</p>
        )}
      </Modal>
    </div>
  );
}
