"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, BookmarkCheck, Check, Info, RefreshCw } from "lucide-react";
import { clsx } from "clsx";
import { ESTIMATED_CREDITS, OWN_LOOK_ID, PICTURE_TAPS, WORD_TAPS, type StudioPlatformId, creditsText } from "@growth-os/shared";
import type { StudioJob, StudioOutput } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { ChangeBox, EarlierWords } from "@/components/posts/ChangeBox";
import { PlatformTabs, PostText } from "@/components/posts/PlatformWords";
import { sendToReview } from "@/lib/client/send-to-review";
import { changeStudioPictureAction, changeStudioWordsAction, estimateStudioAction, generateStudioAction, restoreStudioWordsAction, saveStudioToContentAction } from "@/app/(app)/studio/actions";
import { Lightbox } from "./Lightbox";
import { SaveLook } from "./SaveLook";

interface StudioResultsProps {
  studioJob: StudioJob;
  signedUrls: Record<string, string>;
  canSaveLook: boolean;
  onRedoStarted: (jobId: string) => void;
  onSaved: () => void;
  /** A change is being made: what is there stays on the screen, and nothing else can be started. */
  changing?: boolean;
}

export function StudioResults({ studioJob, signedUrls, canSaveLook, onRedoStarted, onSaved, changing }: StudioResultsProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const many = studioJob.outputs?.length ?? 0;
  // After a change the newest picture is the one to look at.
  const [picked, setPicked] = useState(many > studioJob.variant_count ? many - 1 : 0);
  const [zoom, setZoom] = useState<{ url: string; index: number } | null>(null);
  const [redoCredits, setRedoCredits] = useState<number | null>(null);
  const [pictureCredits, setPictureCredits] = useState<number | null>(null);
  const [contentId, setContentId] = useState<string | null>(studioJob.content_item_id);
  const [sent, setSent] = useState(false);
  const [shown, setShown] = useState<StudioPlatformId>(studioJob.platform);

  const disabled = isPending || Boolean(changing);
  const carousel = studioJob.post_type === "carousel";
  const history = studioJob.history ?? [];
  const outputs = studioJob.outputs ?? [];
  const slides = studioJob.slides ?? [];
  // What is posted on the platform being looked at: its own words, and the picture cut to its shape.
  const version = studioJob.versions.find((v) => v.platform === shown);
  const words = version ?? studioJob.copy ?? {};
  const fitOf = (o: StudioOutput) => (version?.aspect_ratio ? o.fits?.[version.aspect_ratio] : undefined);
  const urlOf = (o: StudioOutput | null | undefined) => (o ? (signedUrls[fitOf(o)?.path ?? o.path] ?? signedUrls[o.path] ?? signedUrls[o.thumb_path]) : undefined);

  useEffect(() => setContentId(studioJob.content_item_id), [studioJob.id, studioJob.content_item_id]);
  // A changed post has not been sent yet.
  const changed = `${many}:${history.length}:${studioJob.copy?.body ?? ""}`;
  useEffect(() => setSent(false), [changed]);
  const [known, setKnown] = useState(many);
  useEffect(() => {
    if (many === known) return;
    setKnown(many);
    setPicked(Math.max(0, many - 1));
  }, [many, known]);

  useEffect(() => {
    let cancelled = false;
    const count = carousel ? 1 : Math.max(1, studioJob.variant_count);
    const price = (n: number) => estimateStudioAction({ model: studioJob.model, aspectRatio: studioJob.aspect_ratio, count: n });
    void price(count).then((res) => {
      if (!cancelled && res.ok) setRedoCredits(res.data.credits);
    });
    // One picture changed costs what one picture costs.
    if (!carousel)
      void price(1).then((res) => {
        if (!cancelled && res.ok) setPictureCredits(res.data.credits);
      });
    return () => {
      cancelled = true;
    };
  }, [carousel, studioJob.model, studioJob.aspect_ratio, studioJob.variant_count]);

  function redo(slide?: number) {
    startTransition(async () => {
      const res = await generateStudioAction({ studioJobId: studioJob.id, ...(slide !== undefined && { slide }) });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify(slide === undefined ? "Making new options…" : `Redoing slide ${slide + 1}…`, "success");
      onRedoStarted(res.data.jobId);
    });
  }

  /** Starts a change and hands its job on, so its progress is shown. */
  function change(start: () => Promise<{ ok: true; data: { jobId: string } } | { ok: false; error: { message: string } }>, done?: () => void) {
    startTransition(async () => {
      const res = await start();
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      done?.();
      onRedoStarted(res.data.jobId);
    });
  }

  function bringBack(index: number) {
    startTransition(async () => {
      const res = await restoreStudioWordsAction({ studioJobId: studioJob.id, index });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Brought back", "success");
        onSaved();
      }
    });
  }

  /** Saves the chosen result to Creative Review, and (optionally) asks someone to review it. */
  function keep(review: boolean) {
    startTransition(async () => {
      const saved = await saveStudioToContentAction({ studioJobId: studioJob.id, variant: carousel ? 0 : picked });
      if (!saved.ok) {
        notify(saved.error.message, "error");
        return;
      }
      setContentId(saved.data.contentItemId);
      const posts = saved.data.contentItemIds.length;
      if (review) {
        const problem = await sendToReview(saved.data.toReview);
        if (problem) {
          notify(`Saved to Creative Review, but not everything was sent for review: ${problem}`, "error");
          onSaved();
          return;
        }
        setSent(true);
        notify(posts > 1 ? `${posts} posts sent to Creative Review` : "Sent to Creative Review", "success");
      } else {
        notify(posts > 1 ? `${posts} posts saved to Creative Review` : "Saved to Creative Review", "success");
      }
      onSaved();
    });
  }

  const unstamped = outputs.some((o) => o.stamped === false) || slides.some((s) => s.output && s.output.stamped === false);
  const complete = carousel ? slides.length > 0 && slides.every((s) => s.output) : outputs.length > 0;
  const caption = [words.hook, words.body, words.cta].filter(Boolean).join("\n\n");

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">{carousel ? "Slides" : (studioJob.outputs ?? []).length > 1 ? "Pick one" : "Your post"}</h3>
        <span className="text-xs text-muted-foreground">This post cost {creditsText(studioJob.cost_credits)}</span>
      </div>

      <PlatformTabs platforms={[studioJob.platform, ...studioJob.versions.map((v) => v.platform)]} value={shown} onChange={setShown} />

      {studioJob.error_message && (
        <p role="status" className="panel flex items-start gap-2 !p-3 text-xs text-foreground">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {studioJob.error_message}
        </p>
      )}
      {unstamped && (
        <p className="panel flex items-start gap-2 !p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> Add a logo on the Business page to have it stamped on your pictures.
        </p>
      )}

      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {carousel
          ? slides.map((s, i) => {
              const url = urlOf(s.output);
              return (
                <div key={s.idx} className="panel flex flex-col overflow-hidden !p-0">
                  {url ? (
                    <button type="button" onClick={() => setZoom({ url, index: i })} aria-label={`View slide ${i + 1}`}>
                      <img src={url} alt={s.title} className="w-full object-cover" />
                    </button>
                  ) : (
                    <div className="flex aspect-square items-center justify-center p-4 text-center text-xs text-muted-foreground">{s.status === "failed" ? (s.error ?? "This slide failed.") : "No image yet"}</div>
                  )}
                  <div className="space-y-1 p-3">
                    <p className="truncate text-xs font-semibold text-foreground">
                      Slide {i + 1}: {s.title}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">{s.caption}</p>
                    <Button variant="ghost" onClick={() => redo(s.idx)} disabled={disabled} className="min-h-[36px] w-full">
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Redo this slide{redoCredits !== null ? ` (${redoCredits})` : ""}
                    </Button>
                  </div>
                </div>
              );
            })
          : outputs.map((o, i) => {
              const url = urlOf(o);
              const chosen = picked === i;
              return (
                <div key={o.path} className={clsx("relative overflow-hidden rounded-xl border-2", chosen ? "border-primary" : "border-border")}>
                  {url ? (
                    <button type="button" onClick={() => setZoom({ url, index: i })} className="block w-full" aria-label={`View option ${i + 1}`}>
                      <img src={url} alt={`Option ${i + 1}`} className="w-full" />
                    </button>
                  ) : (
                    <div className="flex aspect-square items-center justify-center text-xs text-muted-foreground">Preview unavailable</div>
                  )}
                  <button
                    type="button"
                    onClick={() => setPicked(i)}
                    aria-pressed={chosen}
                    aria-label={chosen ? `Option ${i + 1} is selected` : `Use option ${i + 1}`}
                    className={clsx("absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full", chosen ? "bg-primary text-ctaText" : "bg-black/55 text-white")}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
      </div>

      <PostText words={words} />

      <EarlierWords history={history} onBringBack={bringBack} disabled={disabled} />

      <ChangeBox
        disabled={disabled}
        wordTaps={WORD_TAPS}
        wordCredits={ESTIMATED_CREDITS["studio.revise"] ?? 1}
        onWords={(note, done) => change(() => changeStudioWordsAction({ studioJobId: studioJob.id, note }), done)}
        picture={carousel ? undefined : { taps: PICTURE_TAPS, credits: pictureCredits, onChange: (note, done) => change(() => changeStudioPictureAction({ studioJobId: studioJob.id, note, from: picked }), done) }}
        another={carousel ? undefined : { label: studioJob.variant_count > 1 ? `${studioJob.variant_count} more versions` : "Another version", credits: redoCredits, run: () => redo() }}
      />

      {canSaveLook && complete && studioJob.style_id === OWN_LOOK_ID && studioJob.look.direction && (
        <SaveLook key={studioJob.id} studioJobId={studioJob.id} variant={carousel ? 0 : picked} suggested={(studioJob.look.text ?? "").slice(0, 40)} onSaved={onSaved} />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {contentId ? (
          <Link href="/review" className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
            <BookmarkCheck className="h-4 w-4" /> {sent ? "Open Creative Review" : "Saved. Open Creative Review"} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">{complete ? "Send it for review, or just save it in Creative Review." : "Every slide needs a picture before this can be kept."}</span>
        )}
        {contentId && studioJob.unsaved && !sent && <span className="text-xs text-muted-foreground">Changed since you saved. Press Save to update it in Creative Review.</span>}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => keep(false)} disabled={disabled || !complete} className="min-h-[40px]">
            Save
          </Button>
          <Button onClick={() => keep(true)} loading={isPending} disabled={!complete || sent || changing} className="min-h-[40px]">
            {sent ? "Sent" : "Send to Review"} <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>

      {zoom && (
        <Lightbox
          url={zoom.url}
          platform={shown}
          caption={caption}
          hashtags={words.hashtags ?? []}
          onClose={() => setZoom(null)}
          footer={
            !carousel ? (
              <Button
                onClick={() => {
                  setPicked(zoom.index);
                  setZoom(null);
                }}
                className="mt-auto min-h-[40px]"
              >
                <Check className="mr-1.5 h-4 w-4" /> Use this image
              </Button>
            ) : undefined
          }
        />
      )}
    </Card>
  );
}
