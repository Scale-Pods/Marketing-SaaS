"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, RefreshCw } from "lucide-react";
import { CHANGE_LIMITS, CREATE_LIMITS, ESTIMATED_CREDITS, creditsText } from "@growth-os/shared";
import type { CarouselJob, CreateDraft, StudioJob, VideoJob } from "@growth-os/db";
import { changeCarouselAction } from "@/app/(app)/carousel-studio/actions";
import { newIdeasAction } from "@/app/(app)/create/actions";
import { changeStudioPictureAction, changeStudioWordsAction, estimateStudioAction } from "@/app/(app)/studio/actions";
import { Chip } from "@/components/trend-alerts/Chip";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { AttachButton, AttachedChip, attachFile, ideasPrice, type Attached } from "./attach";
import { CreateBox } from "./CreateBox";
import { DraftView } from "./DraftView";
import type { Turn } from "./Bubbles";
import { InChat } from "./chat-context";

export interface ChatItem {
  draft: CreateDraft;
  studioJob: StudioJob | null;
  carousel: CarouselJob | null;
  video: VideoJob | null;
  strategyId?: string;
  turn: Turn;
}

type Shared = Omit<React.ComponentProps<typeof DraftView>, "draft" | "studioJob" | "carousel" | "video" | "strategyId" | "turn">;

interface ChatThreadProps {
  items: ChatItem[];
  shared: Shared;
  /** For asking for another post in the same conversation. Null: this person may only look. */
  box: Omit<React.ComponentProps<typeof CreateBox>, "thread" | "starts" | "chosen"> | null;
}

/** One conversation: every post made in it, oldest first, and one box at the bottom to carry on. */
export function ChatThread({ items, shared, box }: ChatThreadProps) {
  const last = items.at(-1)!;
  const end = useRef<HTMLDivElement>(null);
  // the newest turn is where the eye goes, as in any chat
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [last.draft.id, last.draft.status, last.turn.changes.length]);

  return (
    <InChat.Provider value={true}>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {items.map((item) => (
          <DraftView key={item.draft.id} {...shared} draft={item.draft} studioJob={item.studioJob} carousel={item.carousel} video={item.video} strategyId={item.strategyId} turn={item.turn} />
        ))}
        <div ref={end} />
        {box && <Reply key={last.draft.id} item={last} box={box} />}
      </div>
    </InChat.Provider>
  );
}

type Mode = "words" | "picture" | "ideas" | "post";
const MODE_LABEL: Record<Mode, string> = { words: "Change the words", picture: "Change the picture", ideas: "Other ideas", post: "Another post" };

/** The box at the bottom: what it can do depends on where the last post stands. */
function Reply({ item, box }: { item: ChatItem; box: NonNullable<ChatThreadProps["box"]> }) {
  const { draft, studioJob, carousel, video } = item;
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState("");
  // a picture or PDF added part-way, for new ideas made from it
  const [file, setFile] = useState<Attached | null>(null);
  const [uploading, setUploading] = useState(false);

  async function attach(f: File) {
    setUploading(true);
    try {
      setFile(await attachFile(f, draft.brand_id));
    } catch (e) {
      notify(e instanceof Error ? e.message : "The upload did not finish.", "error");
    } finally {
      setUploading(false);
    }
  }

  const working =
    draft.status === "thinking" || draft.status === "making" || ["drafting", "generating"].includes(studioJob?.status ?? "") || ["drafting", "rendering"].includes(carousel?.status ?? "") || video?.status === "generating";
  const picture = draft.status === "done" && studioJob?.status === "done" && (studioJob.outputs ?? []).length > 0;
  const slides = draft.status === "done" && !video && carousel?.status === "done";
  const modes: Mode[] = picture ? ["words", "picture", "post"] : slides ? ["words", "post"] : ["ideas", "post"];
  const [picked, setPicked] = useState<Mode>(modes[0]!);
  const mode = modes.includes(picked) ? picked : modes[0]!;

  // what one more picture costs, asked of the server
  const [pictureCredits, setPictureCredits] = useState<number | null>(null);
  const model = studioJob?.model;
  const ratio = studioJob?.aspect_ratio;
  useEffect(() => {
    if (!picture || !model || !ratio) return;
    let off = false;
    void estimateStudioAction({ model, aspectRatio: ratio, count: 1 }).then((res) => {
      if (!off && res.ok) setPictureCredits(res.data.credits);
    });
    return () => {
      off = true;
    };
  }, [picture, model, ratio]);

  if (working) {
    return (
      <p role="status" className="card p-4 text-center text-xs text-muted-foreground">
        Working on it. You can type again when this is finished, or press Stop above to end it.
      </p>
    );
  }

  const price = mode === "words" ? (ESTIMATED_CREDITS[studioJob ? "studio.revise" : "carousel.revise"] ?? 1) : mode === "picture" ? pictureCredits : ideasPrice(box.writers, draft.ai, file);
  const note = text.trim();
  const needsWords = mode === "words" || mode === "picture";

  function send() {
    if (isPending || uploading || (needsWords && !note)) return;
    startTransition(async () => {
      const res =
        mode === "ideas"
          ? await newIdeasAction({ draftId: draft.id, note: note.slice(0, CREATE_LIMITS.noteChars), ...(file && { file: { path: file.path, name: file.name.slice(0, 200) } }) })
          : mode === "picture"
            ? await changeStudioPictureAction({ studioJobId: studioJob!.id, note, from: Math.min(CHANGE_LIMITS.pictures - 1, studioJob!.outputs.length - 1) })
            : studioJob
              ? await changeStudioWordsAction({ studioJobId: studioJob.id, note })
              : await changeCarouselAction({ carouselJobId: carousel!.id, note });
      if (!res.ok) {
        notify(res.error.message, "error");
        return;
      }
      setText("");
      setFile(null);
      // other ideas for a finished post start a new turn, which has its own address
      if (mode === "ideas" && "draftId" in res.data && res.data.draftId !== draft.id) router.push(`/create?draft=${res.data.draftId}`);
      else router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="What to do next">
        {modes.map((m) => (
          <Chip key={m} active={mode === m} onClick={() => setPicked(m)}>
            {MODE_LABEL[m]}
          </Chip>
        ))}
      </div>
      {mode === "post" ? (
        <CreateBox {...box} starts={[]} chosen={null} thread={draft.thread_id ?? draft.id} />
      ) : (
        <Card className="space-y-3 !rounded-3xl p-4">
          {mode === "ideas" && file && <AttachedChip file={file} onRemove={() => setFile(null)} />}
          <textarea
            aria-label={mode === "ideas" ? "What to change" : MODE_LABEL[mode]}
            rows={2}
            value={text}
            maxLength={mode === "ideas" ? CREATE_LIMITS.noteChars : CHANGE_LIMITS.noteChars}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={
              mode === "ideas"
                ? "Not quite? Say what to change, e.g. funnier, or more about the coffee"
                : mode === "words"
                  ? "Say what to change, e.g. shorter and warmer"
                  : "Say what to change, e.g. a darker table"
            }
            className="w-full resize-none bg-transparent px-1 py-1 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-3">
            {mode === "ideas" && !file && box.canAttach && (
              <span className="mr-auto">
                <AttachButton busy={uploading} onPick={(f) => void attach(f)} />
              </span>
            )}
            <span className="text-xs text-muted-foreground">{price === null ? "Reading the price…" : `About ${creditsText(price)}`}</span>
            <Button onClick={send} loading={isPending} disabled={uploading || price === null || (needsWords && !note)} className="min-h-[40px] !rounded-full">
              {mode === "ideas" ? <RefreshCw className="mr-1.5 h-4 w-4" /> : <ArrowUp className="mr-1.5 h-4 w-4" />}
              {mode === "ideas" ? "New ideas" : "Send"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
