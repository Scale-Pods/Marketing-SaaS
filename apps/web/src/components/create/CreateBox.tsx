"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronDown, FileText, Film, Paperclip, Sparkles, ThumbsUp, TrendingUp, X } from "lucide-react";
import { clsx } from "clsx";
import {
  BRAND_LOOK_ID, CREATE_LIMITS, CREATE_PLATFORMS, OWN_LOOK_ID, STUDIO_PLATFORMS, STUDIO_STYLES, creditsText, ideasCredits, pdfPages, wantsVideo,
  type CreateSource, type CreateStart, type StudioPlatformId,
} from "@growth-os/shared";
import { askIdeasAction } from "@/app/(app)/create/actions";
import { PlatformTicks } from "@/components/posts/PlatformTicks";
import { LookCard, type LookChoice, type SavedLook } from "@/components/studio/LookCard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { uploadCreateFile } from "@/lib/client/upload";

interface Attached {
  path: string;
  name: string;
  /** Of a picture. */
  preview: string | null;
  contentType: string;
  size: number;
  pages: number | null;
}

const START_ICON = { strategy: CalendarDays, trend: TrendingUp, post: ThumbsUp } as const;

interface CreateBoxProps {
  brandId: string;
  starts: CreateStart[];
  /** What the screen was opened for. */
  chosen: CreateStart | null;
  /** The platforms used last time. */
  platforms: StudioPlatformId[];
  savedLooks: SavedLook[];
  canDeleteLooks: boolean;
  /** Uploading is part of AI Studio. */
  canAttach: boolean;
  canVideo: boolean;
  /** Pictures or slides. */
  canPictures: boolean;
}

/** Step 1: one box for a sentence, a picture or a PDF, with something to start from under it. */
export function CreateBox({ brandId, starts, chosen, platforms: last, savedLooks, canDeleteLooks, canAttach, canVideo, canPictures }: CreateBoxProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [ask, setAsk] = useState(chosen?.ask ?? "");
  const [start, setStart] = useState<CreateStart | null>(chosen);
  const [platforms, setPlatforms] = useState<StudioPlatformId[]>(chosen?.platform ? [chosen.platform] : last);
  // Left alone, the tick follows what is typed: "a video about…" turns it on.
  const [videoTick, setVideoTick] = useState<boolean | null>(null);
  const video = canVideo && (!canPictures || (videoTick ?? (wantsVideo(ask) || chosen?.platform === "youtube")));
  // YouTube takes videos only, so it is left out of a post that is not one.
  const picked = video ? platforms : platforms.filter((p) => CREATE_PLATFORMS.includes(p));
  const sent: StudioPlatformId[] = picked.length ? picked : ["instagram"];
  const [look, setLook] = useState<LookChoice>({ styleId: BRAND_LOOK_ID, text: "", reference: null });
  const [lookOpen, setLookOpen] = useState(false);
  const [file, setFile] = useState<Attached | null>(null);
  const [uploading, setUploading] = useState(false);

  function use(s: CreateStart) {
    setStart(s);
    setAsk(s.ask);
    if (s.platform) setPlatforms([s.platform]);
  }

  async function attach(f: File | undefined) {
    if (!f) return;
    const pdf = f.type === "application/pdf";
    setUploading(true);
    try {
      const bytes = pdf
        ? await f.arrayBuffer().catch(() => {
            throw new Error("That file could not be opened. Close it if it is open somewhere else, then attach it again.");
          })
        : null;
      const pages = bytes ? pdfPages(new Uint8Array(bytes)) : null;
      if (pdf && (f.size > CREATE_LIMITS.pdfBytes || (pages ?? 0) > CREATE_LIMITS.pdfPages)) {
        throw new Error(`That PDF is too long: up to ${CREATE_LIMITS.pdfPages} pages and ${CREATE_LIMITS.pdfBytes / 1024 / 1024} MB. Attach only the pages that matter.`);
      }
      const path = await uploadCreateFile(f, brandId);
      setFile({ path, name: f.name, preview: pdf ? null : URL.createObjectURL(f), contentType: f.type, size: f.size, pages });
      // one picture goes along with a post: this one
      setLook((l) => ({ ...l, reference: null }));
    } catch (e) {
      notify(e instanceof Error ? e.message : "The upload did not finish.", "error");
    } finally {
      setUploading(false);
    }
  }

  const example = look.styleId === OWN_LOOK_ID ? look.reference : null;
  const lookName =
    look.styleId === BRAND_LOOK_ID
      ? "your brand"
      : look.styleId === OWN_LOOK_ID
        ? example ? "like your example" : look.text.trim() ? "in your words" : "we choose"
        : (STUDIO_STYLES.find((s) => s.id === look.styleId)?.label ?? savedLooks.find((s) => s.key === look.styleId)?.label ?? "saved");
  const credits = ideasCredits(file);

  function ideas() {
    const source: { kind: "topic" } | { kind: Exclude<CreateSource, "topic">; id: string } = start ? { kind: start.kind, id: start.id } : { kind: "topic" };
    startTransition(async () => {
      const res = await askIdeasAction({
        brandId,
        ask: ask.trim(),
        platforms: sent,
        video,
        source,
        // a look is for pictures: videos take the brand's colours as they are
        styleId: video ? BRAND_LOOK_ID : look.styleId,
        lookText: !video && look.styleId === OWN_LOOK_ID ? look.text.trim() : "",
        file: file ? { path: file.path, name: file.name.slice(0, 200), use: "show" } : example && !video ? { path: example.key, name: "Example picture", use: "look" } : null,
      });
      if (!res.ok) notify(res.error.message, "error");
      else router.push(`/create?draft=${res.data.draftId}`);
    });
  }

  const StartIcon = start ? START_ICON[start.kind] : null;

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-foreground">What do you want to post?</span>
          <textarea
            id="create-ask"
            rows={3}
            maxLength={CREATE_LIMITS.askChars}
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            placeholder="e.g. We now open on Sundays from 8 to 2, with fresh sourdough and free coffee"
            className="input w-full text-sm"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          {start && StartIcon && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-fill-tertiary px-3 py-1.5 text-xs text-foreground">
              <StartIcon className="h-3.5 w-3.5 shrink-0 text-primary" /> <span className="truncate">{start.label}</span>
              <button type="button" onClick={() => setStart(null)} aria-label="Do not use this start" className="text-muted-foreground hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
          {file ? (
            <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-fill-tertiary py-1 pl-1.5 pr-3 text-xs text-foreground">
              {file.preview ? <img src={file.preview} alt="" className="h-7 w-7 rounded-full object-cover" /> : <FileText className="ml-1 h-4 w-4 text-primary" />}
              <span className="max-w-[220px] truncate">{file.name}</span>
              <button type="button" onClick={() => setFile(null)} aria-label="Remove the file" className="text-muted-foreground hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ) : (
            canAttach && (
              <label className="btn-ghost inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 !px-3.5 !py-1.5 text-xs">
                <Paperclip className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : "Picture or PDF"}
                <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" disabled={uploading} onChange={(e) => void attach(e.target.files?.[0])} className="sr-only" />
              </label>
            )
          )}
          {!video && (
            <button type="button" onClick={() => setLookOpen(!lookOpen)} aria-expanded={lookOpen} className="btn-ghost inline-flex min-h-[36px] items-center gap-1.5 !px-3.5 !py-1.5 text-xs">
              Look: {lookName} <ChevronDown className={clsx("h-3.5 w-3.5 transition-transform", lookOpen && "rotate-180")} />
            </button>
          )}
        </div>
        {file && (
          <p className="text-xs text-muted-foreground">
            {!file.preview ? "We take the facts for your post from this PDF." : video ? "We read what is in this picture. It is not shown in the video." : "What is in this picture is shown in your post."}
          </p>
        )}

        <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
          <PlatformTicks value={sent} onChange={setPlatforms} kind={video ? "video" : "picture"} only={video ? STUDIO_PLATFORMS : CREATE_PLATFORMS} />
          {canVideo && canPictures && (
            <button
              type="button"
              role="switch"
              aria-checked={video}
              onClick={() => setVideoTick(!video)}
              className={clsx("ml-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border-2 px-3.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", video ? "border-primary text-primary" : "border-border text-foreground")}
            >
              <Film className="h-3.5 w-3.5" /> Make it a video {video && <Check className="h-3.5 w-3.5" aria-hidden />}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-xs text-muted-foreground">About {creditsText(credits)}. {video ? "Nothing is filmed yet." : "No picture is made yet."}</span>
          <Button onClick={ideas} loading={isPending} disabled={uploading || (!ask.trim() && !file)} className="min-h-[40px]">
            <Sparkles className="mr-1.5 h-4 w-4" /> Show me three ideas
          </Button>
        </div>
      </Card>

      {lookOpen && !video && (
        <LookCard
          value={look}
          onChange={setLook}
          // the shape follows the platforms
          onShape={() => {}}
          brandId={brandId}
          saved={savedLooks}
          canDelete={canDeleteLooks}
          takesPicture={canAttach && !file}
          noPicture={file ? "One file at a time: remove the one above to show an example of the look." : "An example picture needs Edit access to AI Studio."}
          onBusy={setUploading}
          onDeleted={() => router.refresh()}
          brandLook
        />
      )}

      {starts.length > 0 && (
        <section aria-label="Start from" className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">Or start from</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {starts.map((s) => {
              const Icon = START_ICON[s.kind];
              const active = start?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => use(s)}
                  className={clsx("rounded-xl border-2 bg-fill-tertiary p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", active ? "border-primary" : "border-border hover:border-primary/40")}
                >
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                    <Icon className="h-3.5 w-3.5" /> {s.label}
                  </span>
                  <span className="mt-1 line-clamp-2 block text-xs text-foreground">{s.title}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
