"use client";

import { useEffect, useState, useTransition } from "react";
import { Save, Wand2 } from "lucide-react";
import type { StudioJob } from "@growth-os/db";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { estimateStudioAction, generateStudioAction, updateStudioDraftAction } from "@/app/(app)/studio/actions";

interface StudioBriefEditorProps {
  studioJob: StudioJob;
  onSaved: () => void;
  onPicturesStarted: (jobId: string) => void;
}

const field = "block space-y-1.5 text-xs font-semibold text-foreground";

/** The copy and the image prompt, editable before any picture is paid for. */
export function StudioBriefEditor({ studioJob, onSaved, onPicturesStarted }: StudioBriefEditorProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();

  const [hook, setHook] = useState(studioJob.copy?.hook ?? "");
  const [body, setBody] = useState(studioJob.copy?.body ?? "");
  const [hashtags, setHashtags] = useState((studioJob.copy?.hashtags ?? []).join(" "));
  const [cta, setCta] = useState(studioJob.copy?.cta ?? "");
  const [prompt, setPrompt] = useState(studioJob.image_prompt ?? "");
  const [slides, setSlides] = useState(studioJob.slides ?? []);
  const [credits, setCredits] = useState<number | null>(null);

  const carousel = studioJob.post_type === "carousel";
  const count = carousel ? Math.max(1, studioJob.slides?.length || studioJob.slide_count || 1) : Math.max(1, studioJob.variant_count || 1);

  useEffect(() => {
    let cancelled = false;
    void estimateStudioAction({ model: studioJob.model, aspectRatio: studioJob.aspect_ratio, count }).then((res) => {
      if (!cancelled && res.ok) setCredits(res.data.credits);
    });
    return () => {
      cancelled = true;
    };
  }, [studioJob.model, studioJob.aspect_ratio, count]);

  async function save(): Promise<boolean> {
    const res = await updateStudioDraftAction({
      studioJobId: studioJob.id,
      copy: {
        hook: hook.trim(),
        body: body.trim(),
        cta: cta.trim(),
        hashtags: hashtags
          .split(/[\s,]+/)
          .map((t) => t.trim().replace(/^#+/, ""))
          .filter(Boolean)
          .map((t) => `#${t}`),
      },
      ...(carousel ? { slides: slides.map((s) => ({ idx: s.idx, title: s.title, caption: s.caption, imagePrompt: s.image_prompt })) } : { imagePrompt: prompt.trim() }),
    });
    if (!res.ok) notify(res.error.message, "error");
    return res.ok;
  }

  const saveOnly = () =>
    startTransition(async () => {
      if (await save()) {
        notify("Draft saved", "success");
        onSaved();
      }
    });

  // What is on screen is what gets drawn: edits are saved first, and nothing is generated if that fails.
  const generate = () =>
    startTransition(async () => {
      if (!(await save())) return;
      const res = await generateStudioAction({ studioJobId: studioJob.id });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      notify("Making pictures…", "success");
      onPicturesStarted(res.data.jobId);
    });

  const setSlide = (idx: number, patch: Partial<(typeof slides)[number]>) => setSlides((prev) => prev.map((s) => (s.idx === idx ? { ...s, ...patch } : s)));
  const noun = carousel ? (count === 1 ? "slide" : "slides") : count === 1 ? "image" : "images";

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-5">
        <h3 className="text-sm font-semibold text-foreground">Copy</h3>
        <label className={field}>
          Hook
          <input value={hook} maxLength={300} onChange={(e) => setHook(e.target.value)} className="input w-full font-normal" />
        </label>
        <label className={field}>
          Body
          <textarea rows={4} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} className="input w-full font-normal" />
        </label>
        <label className={field}>
          Call to action
          <input value={cta} maxLength={300} onChange={(e) => setCta(e.target.value)} className="input w-full font-normal" />
        </label>
        <label className={field}>
          Hashtags
          <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#marketing #growth" className="input w-full font-normal" />
        </label>
      </Card>

      <Card className="space-y-3 p-5">
        <h3 className="text-sm font-semibold text-foreground">{carousel ? `Slides (${slides.length})` : "Image prompt"}</h3>
        <p className="text-xs text-muted-foreground">Written by AI from your source, in the look you picked. Edit anything before generating: no picture has been paid for yet.</p>
        {carousel ? (
          <div className="grid gap-3 md:grid-cols-2">
            {slides.map((s, i) => (
              <div key={s.idx} className="panel space-y-2 !p-3.5">
                <p className="text-xs font-semibold text-primary">Slide {i + 1}</p>
                <input aria-label={`Slide ${i + 1} title`} maxLength={120} value={s.title} onChange={(e) => setSlide(s.idx, { title: e.target.value })} className="input w-full" />
                <textarea aria-label={`Slide ${i + 1} caption`} rows={2} maxLength={600} value={s.caption} onChange={(e) => setSlide(s.idx, { caption: e.target.value })} className="input w-full !text-xs" />
                <textarea aria-label={`Slide ${i + 1} image prompt`} rows={3} maxLength={4000} value={s.image_prompt} onChange={(e) => setSlide(s.idx, { image_prompt: e.target.value })} className="input w-full !text-xs" />
              </div>
            ))}
          </div>
        ) : (
          <textarea aria-label="Image prompt" rows={5} maxLength={4000} value={prompt} onChange={(e) => setPrompt(e.target.value)} className="input w-full" />
        )}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          {credits !== null && (
            <span className="text-xs font-semibold text-primary">
              About {credits} credits for {count} {noun}
            </span>
          )}
          <Button variant="ghost" onClick={saveOnly} disabled={isPending} className="min-h-[40px]">
            <Save className="mr-1.5 h-4 w-4" /> Save draft
          </Button>
          <Button onClick={generate} loading={isPending} disabled={carousel ? slides.length === 0 : !prompt.trim()} className="min-h-[40px]">
            <Wand2 className="mr-1.5 h-4 w-4" /> Generate {count} {noun}
          </Button>
        </div>
      </Card>
    </div>
  );
}
