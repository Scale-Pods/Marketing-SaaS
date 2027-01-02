"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronDown, Film, GalleryHorizontalEnd, Image as ImageIcon, LayoutGrid, MessagesSquare, PlugZap, Sparkles, ThumbsUp, TrendingUp, X } from "lucide-react";
import { clsx } from "clsx";
import {
  BRAND_LOOK_ID, CREATE_AGENTS, CREATE_LIMITS, CREATE_PLATFORMS, CREATE_SKILLS, OWN_LOOK_ID, STUDIO_PLATFORMS, STUDIO_STYLES, creditsText, wantsVideo,
  type AiChoiceId, type CreateAgentId, type CreateSource, type CreateStart, type StudioPlatformId,
} from "@growth-os/shared";
import { askIdeasAction } from "@/app/(app)/create/actions";
import { PlatformTicks } from "@/components/posts/PlatformTicks";
import { LookCard, type LookChoice, type SavedLook } from "@/components/studio/LookCard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { AttachButton, AttachedChip, attachFile, ideasPrice, type Attached } from "./attach";

const START_ICON = { strategy: CalendarDays, trend: TrendingUp, post: ThumbsUp } as const;
const AGENT_ICON = { post: LayoutGrid, picture: ImageIcon, carousel: GalleryHorizontalEnd, video: Film } as const;

/** An AI that can write, with what three ideas cost. */
export interface WriterChoice {
  id: AiChoiceId;
  label: string;
  name: string | null;
  credits: number;
}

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
  /** Who this person may talk to. */
  agents: CreateAgentId[];
  writers: WriterChoice[];
  /** Asked inside a conversation: the new post joins it, and the box is the small one at the bottom. */
  thread?: string;
  /** People who may use Ask AI are offered it beside the other agents. */
  canAsk?: boolean;
}

/** Step 1: one box for a sentence, a picture or a PDF, with something to start from under it. */
export function CreateBox({ brandId, starts, chosen, platforms: last, savedLooks, canDeleteLooks, canAttach, agents, writers, thread, canAsk }: CreateBoxProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [ask, setAsk] = useState(chosen?.ask ?? "");
  const [start, setStart] = useState<CreateStart | null>(chosen);
  const [platforms, setPlatforms] = useState<StudioPlatformId[]>(chosen?.platform ? [chosen.platform] : last);
  // Left alone, the agent follows what is typed: "a video about…" turns to the video maker.
  const [picked_, setPickedAgent] = useState<CreateAgentId | null>(null);
  const canVideo = agents.includes("video");
  const canPictures = agents.some((a) => a !== "video");
  const usual: CreateAgentId = canVideo && (!canPictures || wantsVideo(ask) || chosen?.platform === "youtube") ? "video" : (agents.find((a) => a !== "video") ?? "video");
  const agent = picked_ && agents.includes(picked_) ? picked_ : usual;
  const video = agent === "video";
  const [skill, setSkill] = useState("");
  const [ai, setAi] = useState<AiChoiceId>("fast");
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

  async function attach(f: File) {
    setUploading(true);
    try {
      setFile(await attachFile(f, brandId));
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
  const credits = ideasPrice(writers, ai, file);

  function ideas() {
    const source: { kind: "topic" } | { kind: Exclude<CreateSource, "topic">; id: string } = start ? { kind: start.kind, id: start.id } : { kind: "topic" };
    startTransition(async () => {
      const res = await askIdeasAction({
        brandId,
        ask: ask.trim(),
        platforms: sent,
        video,
        agent,
        skill: skill || null,
        ai,
        ...(thread && { thread }),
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

  const send = () => {
    if (!uploading && !isPending && (ask.trim() || file)) ideas();
  };
  const select = "input !min-h-[36px] !w-auto max-w-full !rounded-full !py-1.5 !pl-3.5 !pr-8 !text-xs";

  return (
    <div className="space-y-4">
      {!thread && (
        <section aria-label="Who to talk to" className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">Who do you want to talk to?</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {CREATE_AGENTS.filter((a) => agents.includes(a.id)).map((a) => {
              const Icon = AGENT_ICON[a.id];
              const on = a.id === agent;
              return (
                <button key={a.id} type="button" aria-pressed={on} onClick={() => setPickedAgent(a.id)} className={clsx("panel flex flex-col gap-1.5 !p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", on ? "ring-2 ring-primary" : "hover:bg-fill-secondary")}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden /> {a.label}
                  </span>
                  <span className="text-[11px] leading-snug text-muted-foreground">{a.about}</span>
                </button>
              );
            })}
            {canAsk && (
              <Link href="/ask" className="panel flex flex-col gap-1.5 !p-3 transition-colors hover:bg-fill-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <MessagesSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden /> Ask AI
                </span>
                <span className="text-[11px] leading-snug text-muted-foreground">Plans, questions about your work and drafts.</span>
              </Link>
            )}
          </div>
        </section>
      )}

      <Card className="space-y-3 !rounded-3xl p-4">
        {(start || file) && (
          <div className="flex flex-wrap items-center gap-2">
            {start && StartIcon && (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-fill-tertiary px-3 py-1.5 text-xs text-foreground">
                <StartIcon className="h-3.5 w-3.5 shrink-0 text-primary" /> <span className="truncate">{start.label}</span>
                <button type="button" onClick={() => setStart(null)} aria-label="Do not use this start" className="text-muted-foreground hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
            {file && <AttachedChip file={file} onRemove={() => setFile(null)} />}
          </div>
        )}
        <textarea
          id="create-ask"
          aria-label="What do you want to post?"
          rows={thread ? 2 : 3}
          maxLength={CREATE_LIMITS.askChars}
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, as in a chat; Shift+Enter starts a new line
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={thread ? "Another post in this chat: what do you want to post?" : "What do you want to post? e.g. We now open on Sundays from 8 to 2, with fresh sourdough and free coffee"}
          className="w-full resize-none bg-transparent px-1 py-1 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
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
              onClick={() => setPickedAgent(video ? (agents.find((a) => a !== "video") ?? "video") : "video")}
              className={clsx("ml-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border-2 px-3.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", video ? "border-primary text-primary" : "border-border text-foreground")}
            >
              <Film className="h-3.5 w-3.5" /> Make it a video {video && <Check className="h-3.5 w-3.5" aria-hidden />}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {!file && canAttach && <AttachButton busy={uploading} onPick={(f) => void attach(f)} />}
          {!video && (
            <button type="button" onClick={() => setLookOpen(!lookOpen)} aria-expanded={lookOpen} className="btn-ghost inline-flex min-h-[36px] items-center gap-1.5 !rounded-full !px-3.5 !py-1.5 text-xs">
              Look: {lookName} <ChevronDown className={clsx("h-3.5 w-3.5 transition-transform", lookOpen && "rotate-180")} />
            </button>
          )}
          {thread && agents.length > 1 && (
            <select aria-label="Who to talk to" value={agent} onChange={(e) => setPickedAgent(e.target.value as CreateAgentId)} className={select}>
              {CREATE_AGENTS.filter((a) => agents.includes(a.id)).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Skill: the kind of post" value={skill} onChange={(e) => setSkill(e.target.value)} className={select}>
            <option value="">Skill: any kind of post</option>
            {CREATE_SKILLS.map((k) => (
              <option key={k.id} value={k.id}>
                Skill: {k.label}
              </option>
            ))}
          </select>
          {writers.length > 1 && (
            <select aria-label="Which AI writes" value={ai} onChange={(e) => setAi(e.target.value as AiChoiceId)} className={select}>
              {writers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name ?? "Fast AI"}
                </option>
              ))}
            </select>
          )}
          <span className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <span className="text-xs text-muted-foreground">About {creditsText(credits)}. {video ? "Nothing is filmed yet." : "No picture is made yet."}</span>
            <Button onClick={ideas} loading={isPending} disabled={uploading || (!ask.trim() && !file)} className="min-h-[40px] !rounded-full">
              <Sparkles className="mr-1.5 h-4 w-4" /> Show me three ideas
            </Button>
          </span>
        </div>
        {!thread && (
          <Link href="/settings/ai-apps" className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground">
            <PlugZap className="h-3.5 w-3.5" aria-hidden /> Use Growth OS from your own Claude or ChatGPT (MCP)
          </Link>
        )}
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
