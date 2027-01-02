"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AlertCircle, ArrowDown, ArrowRight, ArrowUp, BookmarkCheck, Check, Clock, Download, Film, Music, RefreshCw, Save, Sparkles, Trash2, Volume2 } from "lucide-react";
import { ASSEMBLY_MAKE_SECONDS, ENGINE_LABEL, ON_SCREEN_TEXT_MAX, SHOT_MAKE_SECONDS, VOICES, allShotsMade, runNeeds, shotProblem, type StudioPlatformId, type VideoEstimate, type VideoRedo } from "@growth-os/shared";
import type { VideoJob, VideoShot } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { estimateVideoAction, generateVideoAction, saveVideoToContentAction, updateVideoStoryboardAction } from "@/app/(app)/video-studio/actions";
import { PlatformTabs, PlatformWords, PostText, draftsOf, versionsOf, wordsOf } from "@/components/posts/PlatformWords";
import { sendToReview } from "@/lib/client/send-to-review";
import { VideoCostModal } from "./VideoCostModal";

export type VideoAccess = "view" | "edit" | "full";

const FIELD = "input w-full !min-h-0 !px-2.5 !py-1.5 !text-xs";

const SHOT_STATUS: Record<VideoShot["status"], string> = { pending: "Waiting", generating: "Making it", done: "Made", failed: "Failed" };

interface Props {
  video: VideoJob;
  signedUrls: Record<string, string>;
  access: VideoAccess;
  onChanged: () => void;
}

/** One video: its storyboard (editable), the price and the make button, live progress, and the finished result. */
export function VideoWorkPanel({ video, signedUrls, access, onChanged }: Props) {
  const isClips = video.mode === "clips";
  const working = video.status === "drafting" || video.status === "generating";
  const canEditStoryboard = isClips && !working && video.shots.length > 0;

  return (
    <div className="space-y-6">
      {video.status === "failed" && (
        <div role="alert" className="flex items-start gap-2.5 panel !bg-destructive/10 !p-4 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            <p className="font-semibold">This video did not finish</p>
            <p className="mt-0.5 text-xs">{video.error_message ?? "Something went wrong. Please try again."}</p>
            {isClips && video.shots.some((s) => s.status === "done") && (
              <p className="mt-1 text-xs">The shots that were made are kept. Making the video again only makes what is missing.</p>
            )}
          </div>
        </div>
      )}

      {working && video.mode === "clips" && video.status === "generating" && <ShotProgress video={video} />}

      {/* The finished video first: it is what you came back to look at. The storyboard stays below for reworking a shot. */}
      {video.status === "done" && <ResultCard video={video} signedUrls={signedUrls} access={access} onChanged={onChanged} />}

      {canEditStoryboard && <StoryboardEditor key={`${video.id}:${video.updated_at}`} video={video} access={access} onChanged={onChanged} />}

      {!working && video.status !== "done" && !isClips && video.status === "failed" && (
        <EmptyState icon={<Film className="h-5 w-5" />} title="Start a new motion video" hint="Close this, choose New video and pick the carousel again." />
      )}
    </div>
  );
}

/** The time now, moving once a second while something is being made. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Longer than this with no worker picking the video up is worth saying out loud. */
const QUIET_AFTER_SECONDS = 60;

export function ShotProgress({ video }: { video: VideoJob }) {
  const now = useNow();
  const stage = video.progress?.stage;
  const stageLabel: Record<string, string> = { queued: "Waiting for a free worker", voiceover: "Recording the voiceover", music: "Composing the music", clips: "Making the shots", joining: "Joining the shots, logo and words" };
  const since = (at: string | null | undefined) => (at ? Math.max(0, (now - new Date(at).getTime()) / 1000) : 0);
  const waiting = !stage || stage === "queued";
  const quiet = waiting && since(video.updated_at) > QUIET_AFTER_SECONDS;

  // What is left: a full estimate for shots not started, the remainder for the one being made, then the join.
  const leftForShots = video.shots.reduce((n, s) => {
    if (s.status === "done") return n;
    return n + (s.status === "generating" ? Math.max(10, SHOT_MAKE_SECONDS - since(s.started_at)) : SHOT_MAKE_SECONDS);
  }, 0);
  const minutesLeft = Math.max(1, Math.ceil((leftForShots + ASSEMBLY_MAKE_SECONDS) / 60));

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-foreground">{stage ? (stageLabel[stage] ?? "Working") : "Working"}</span>
        <span className="text-muted-foreground">
          {video.progress?.done ?? 0} of {video.progress?.total ?? video.shots.length} shots made · $ {video.cost_usd.toFixed(2)} spent so far · about {minutesLeft} min left (estimate)
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {video.shots.map((s, at) => {
          const spent = since(s.started_at);
          const width = s.status === "done" || s.status === "failed" ? 100 : s.status === "generating" ? Math.max(6, Math.min(95, (spent / SHOT_MAKE_SECONDS) * 100)) : 4;
          const left = Math.ceil(SHOT_MAKE_SECONDS - spent);
          return (
            <div key={s.idx} className="space-y-1 panel !p-3 text-xs">
              <div className="flex justify-between">
                <span className="font-medium text-foreground">Shot {at + 1}</span>
                <span className="text-muted-foreground">{SHOT_STATUS[s.status]}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-fill-tertiary">
                <div className={`h-full rounded-full transition-all ${s.status === "failed" ? "bg-destructive" : "bg-primary"}`} style={{ width: `${width}%` }} />
              </div>
              {s.status === "generating" && s.started_at && <p className="text-[11px] text-muted-foreground">{left > 5 ? `About ${left}s left` : "Taking a little longer than usual, still working"}</p>}
              {s.status === "failed" && s.error && <p className="text-destructive">{s.error}</p>}
            </div>
          );
        })}
      </div>
      {quiet && (
        <p role="status" className="panel !bg-primary/10 !p-3 text-xs text-foreground">
          No worker has picked this up yet. Nothing has been charged. Check back in a few minutes.
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">You can close this: the video keeps being made.</p>
    </Card>
  );
}

export function ResultCard({ video, signedUrls, access, onChanged }: { video: VideoJob; signedUrls: Record<string, string>; access: VideoAccess; onChanged: () => void }) {
  const { notify } = useToast();
  const [pending, startTransition] = useTransition();
  const src = video.outputs.video_path ? signedUrls[video.outputs.video_path] : undefined;
  const poster = video.outputs.thumb_path ? signedUrls[video.outputs.thumb_path] : undefined;

  const [sent, setSent] = useState(false);
  const [shown, setShown] = useState<StudioPlatformId>(video.platform);

  /** Saves the video to Creative Review, and (optionally) asks someone to review it. */
  function keep(review: boolean) {
    startTransition(async () => {
      const saved = await saveVideoToContentAction({ videoJobId: video.id });
      if (!saved.ok) {
        notify(saved.error.message, "error");
        return;
      }
      const posts = saved.data.contentItemIds.length;
      if (!review) notify(posts > 1 ? `${posts} posts saved to Creative Review` : "Saved to Creative Review", "success");
      else {
        const problem = await sendToReview(saved.data.toReview);
        if (problem) notify(`Saved to Creative Review, but not everything was sent for review: ${problem}`, "error");
        else {
          setSent(true);
          notify(posts > 1 ? `${posts} posts sent to Creative Review` : "Sent to Creative Review", "success");
        }
      }
      onChanged();
    });
  }

  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-foreground">Your video</h2>
          <p className="text-xs text-muted-foreground">
            {video.outputs.seconds ? `${Math.round(video.outputs.seconds)} seconds` : ""}
            {video.outputs.width ? ` · ${video.outputs.width}×${video.outputs.height}` : ""}
            {video.cost_usd > 0 ? ` · cost $${video.cost_usd.toFixed(2)} (${video.cost_credits} credits)` : " · free"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {src && (
            <a href={src} target="_blank" rel="noopener noreferrer" className="btn-ghost inline-flex min-h-[40px] items-center text-xs">
              <Download className="mr-1.5 h-4 w-4" />
              Download
            </a>
          )}
          {video.content_item_id ? (
            <Link href="/review" className="btn-ghost inline-flex min-h-[40px] items-center">
              <Check className="mr-1.5 h-4 w-4" />
              {sent ? "Open Creative Review" : "Saved to content"}
            </Link>
          ) : (
            <Button type="button" variant="ghost" disabled={access === "view" || pending} onClick={() => keep(false)} className="min-h-[40px]">
              <BookmarkCheck className="mr-1.5 h-4 w-4" />
              Save
            </Button>
          )}
          <Button type="button" loading={pending} disabled={access === "view" || sent} onClick={() => keep(true)} className="min-h-[40px]">
            {sent ? "Sent" : "Send to Review"}
            <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>
      {src ? (
        <video src={src} poster={poster} controls playsInline className="max-h-[70vh] w-full max-w-xl rounded-2xl bg-black" />
      ) : (
        <EmptyState icon={<Film className="h-5 w-5" />} title="The preview link has expired" hint="Reload the page to get a fresh link." />
      )}
      <PlatformTabs platforms={[video.platform, ...video.versions.map((v) => v.platform)]} value={shown} onChange={setShown} />
      <PostText words={video.versions.find((v) => v.platform === shown) ?? video.copy} />
    </Card>
  );
}

function StoryboardEditor({ video, access, onChanged }: { video: VideoJob; access: VideoAccess; onChanged: () => void }) {
  const { notify } = useToast();
  const [saving, startSave] = useTransition();
  const [starting, startMake] = useTransition();

  const savedPosts = useMemo(() => draftsOf(video.platform, video.copy, video.versions), [video]);
  const [posts, setPosts] = useState(savedPosts);
  const [shots, setShots] = useState(video.shots.map((s) => ({ idx: s.idx, seconds: s.seconds, scene: s.scene, onScreenText: s.on_screen_text })));
  const [voiceover, setVoiceover] = useState(video.voiceover);
  const [voiceId, setVoiceId] = useState(video.voice_id ?? "Charon");
  const [voiceScript, setVoiceScript] = useState(video.voice_script ?? "");
  const [music, setMusic] = useState(video.music);

  const [modalOpen, setModalOpen] = useState(false);
  // Which single part the price window is about; null means "whatever is still missing".
  const [redo, setRedo] = useState<VideoRedo | null>(null);
  const [estimate, setEstimate] = useState<VideoEstimate | null>(null);
  const [alreadySpent, setAlreadySpent] = useState(0);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);

  const canEdit = access !== "view";
  const canSpend = access === "full";
  const dirty = useMemo(
    () =>
      JSON.stringify(posts) !== JSON.stringify(savedPosts) ||
      voiceover !== video.voiceover ||
      voiceId !== (video.voice_id ?? "Charon") ||
      voiceScript !== (video.voice_script ?? "") ||
      music !== video.music ||
      shots.length !== video.shots.length ||
      shots.some((s, i) => s.idx !== video.shots[i]?.idx || s.scene !== video.shots[i]?.scene || s.seconds !== video.shots[i]?.seconds || s.onScreenText !== video.shots[i]?.on_screen_text),
    [posts, savedPosts, shots, voiceover, voiceId, voiceScript, music, video],
  );
  const problems = shots.map((s) => shotProblem(s.scene));
  const totalSeconds = shots.reduce((n, s) => n + s.seconds, 0);
  const toMake = video.shots.filter((s) => s.status !== "done").length;
  // One part can be redone only on a complete video with nothing left unsaved.
  const canRedo = canSpend && !dirty && (video.status === "done" || video.status === "failed") && allShotsMade(video);
  const redoShotNumber = redo && "shot" in redo ? video.shots.findIndex((s) => s.idx === redo.shot) + 1 : 0;
  const redoTitle = !redo ? "Make this video" : "shot" in redo ? `Make shot ${redoShotNumber} again` : redo.audio === "voice" ? "Record the voiceover again" : "Make new music";

  function updateShot(i: number, patch: Partial<(typeof shots)[number]>) {
    setShots((prev) => prev.map((s, at) => (at === i ? { ...s, ...patch } : s)));
  }

  function moveShot(i: number, by: -1 | 1) {
    setShots((prev) => {
      const next = [...prev];
      const [shot] = next.splice(i, 1);
      next.splice(i + by, 0, shot!);
      return next;
    });
  }

  const removeShot = (i: number) => setShots((prev) => prev.filter((_, at) => at !== i));

  function save() {
    const bad = problems.findIndex(Boolean);
    if (bad >= 0) {
      notify(`Shot ${bad + 1}: ${problems[bad]}`, "error");
      return;
    }
    startSave(async () => {
      const res = await updateVideoStoryboardAction({
        videoJobId: video.id,
        shots,
        order: shots.map((s) => s.idx),
        copy: wordsOf(posts[0]!, false),
        ...(posts.length > 1 && { versions: versionsOf(posts, false) }),
        voiceover,
        voiceId,
        voiceScript,
        music,
      });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Storyboard saved", "success");
        onChanged();
      }
    });
  }

  async function openMake(part: VideoRedo | null = null) {
    setRedo(part);
    setModalOpen(true);
    setEstimating(true);
    setEstimateError(null);
    setEstimate(null);
    const res = await estimateVideoAction({
      engine: video.engine ?? "gemini-omni-1.2-flash",
      resolution: video.resolution ?? "720p",
      // The same sum the server uses, so the price shown is the price charged.
      ...runNeeds(video, part ?? undefined),
      videoJobId: video.id,
    });
    setEstimating(false);
    if (!res.ok) setEstimateError(res.error.message);
    else {
      setEstimate(res.data.estimate);
      setAlreadySpent(res.data.alreadySpentUsd);
    }
  }

  function confirmMake() {
    startMake(async () => {
      const res = await generateVideoAction({ videoJobId: video.id, ...(redo && { redo }) });
      if (!res.ok) {
        setEstimateError(res.error.message);
        return;
      }
      setModalOpen(false);
      notify(redo ? "Making the new take…" : "Making your video…", "success");
      onChanged();
    });
  }

  return (
    <Card className="space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-foreground">Storyboard ({shots.length} shot{shots.length === 1 ? "" : "s"})</h2>
          <p className="text-xs text-muted-foreground">
            Describe what the camera sees. Words, logos and speech go in the on-screen text and voiceover, never in the scene.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="blue">
            <Clock className="mr-1 inline h-3 w-3" />
            Total length: {totalSeconds}s
          </Badge>
          <Badge tone="grey">
            {ENGINE_LABEL[video.engine ?? "gemini-omni-1.2-flash"]} · {video.resolution ?? "720p"} · {video.aspect_ratio}
          </Badge>
        </div>
      </div>

      <PlatformWords drafts={posts} onChange={setPosts} disabled={!canEdit} />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {shots.map((shot, i) => {
          // Found by the shot's own number: after moving shots around, its position says nothing.
          const saved = video.shots.find((s) => s.idx === shot.idx);
          const made = saved?.status === "done";
          return (
            <div key={shot.idx} className="space-y-2.5 panel !p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  Shot {i + 1}
                  {made && <Badge tone="green">Made</Badge>}
                </span>
                <span className="ml-auto flex items-center">
                  <button type="button" onClick={() => moveShot(i, -1)} disabled={!canEdit || i === 0} aria-label={`Move shot ${i + 1} earlier`} className="p-1.5 text-muted-foreground hover:text-primary disabled:opacity-25">
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => moveShot(i, 1)} disabled={!canEdit || i === shots.length - 1} aria-label={`Move shot ${i + 1} later`} className="p-1.5 text-muted-foreground hover:text-primary disabled:opacity-25">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => removeShot(i)} disabled={!canEdit || shots.length === 1} aria-label={`Remove shot ${i + 1}`} title={made ? "Removing a made shot throws its clip away when you save" : "Remove shot"} className="p-1.5 text-muted-foreground hover:text-destructive disabled:opacity-25">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
                <select
                  aria-label={`Shot ${i + 1} length`}
                  value={shot.seconds}
                  disabled={!canEdit}
                  onChange={(e) => updateShot(i, { seconds: Number(e.target.value) as 4 | 6 | 8 })}
                  className="input !min-h-[32px] !w-auto !px-2 !py-1 !text-xs"
                >
                  <option value={4}>4s</option>
                  <option value={6}>6s</option>
                  <option value={8}>8s</option>
                </select>
              </div>
              <textarea
                rows={4}
                value={shot.scene}
                disabled={!canEdit}
                maxLength={900}
                onChange={(e) => updateShot(i, { scene: e.target.value })}
                aria-label={`Shot ${i + 1} scene`}
                placeholder="What the camera sees…"
                className={FIELD}
              />
              {problems[i] && <p className="text-[11px] text-destructive">{problems[i]}</p>}
              <input
                type="text"
                value={shot.onScreenText}
                disabled={!canEdit}
                maxLength={ON_SCREEN_TEXT_MAX}
                onChange={(e) => updateShot(i, { onScreenText: e.target.value })}
                aria-label={`Shot ${i + 1} on-screen text`}
                placeholder="On-screen text (optional)"
                className={`${FIELD} min-h-[36px]`}
              />
              {made && (shot.scene !== saved?.scene || shot.seconds !== saved?.seconds) && (
                <p className="text-[11px] text-muted-foreground">Changing the scene or length means this shot is made again.</p>
              )}
              {made && canRedo && (
                <button type="button" onClick={() => openMake({ shot: shot.idx })} aria-label={`Make shot ${i + 1} again`} className="inline-flex min-h-[32px] items-center text-xs font-semibold text-primary hover:underline">
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Redo this shot
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
        <div className="space-y-3 panel !p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
              <Volume2 className="h-4 w-4 text-primary" />
              Voiceover
            </span>
            <Toggle on={voiceover} disabled={!canEdit} onChange={setVoiceover} />
          </div>
          {voiceover && (
            <div className="space-y-2">
              <select aria-label="Voice" value={voiceId} disabled={!canEdit} onChange={(e) => setVoiceId(e.target.value)} className={`${FIELD} min-h-[40px]`}>
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} ({v.tone})
                  </option>
                ))}
              </select>
              <textarea rows={3} value={voiceScript} disabled={!canEdit} maxLength={1500} onChange={(e) => setVoiceScript(e.target.value)} aria-label="Voiceover script" placeholder="What the voice says…" className={FIELD} />
              {canRedo && video.voiceover && video.audio.voice_path && (
                <button type="button" onClick={() => openMake({ audio: "voice" })} className="inline-flex min-h-[32px] items-center text-xs font-semibold text-primary hover:underline">
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Record the voice again
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 panel !p-4">
          <div className="flex items-center gap-2.5">
            <Music className="h-4 w-4 text-primary" />
            <div>
              <p className="text-xs font-semibold text-foreground">Background music</p>
              <p className="text-[11px] text-muted-foreground">An instrumental track mixed quietly under the voice.</p>
              {canRedo && video.music && video.audio.music_path && (
                <button type="button" onClick={() => openMake({ audio: "music" })} className="inline-flex min-h-[32px] items-center text-xs font-semibold text-primary hover:underline">
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Make new music
                </button>
              )}
            </div>
          </div>
          <Toggle on={music} disabled={!canEdit} onChange={setMusic} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <p className="text-xs text-muted-foreground">
          {!canSpend ? "Making the video costs credits, so it needs Full access to Video Studio." : dirty ? "Save your changes before making the video." : `${toMake} of ${video.shots.length} shot${video.shots.length === 1 ? "" : "s"} still to make. You see the price first.`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" loading={saving} disabled={!canEdit || !dirty} onClick={save} className="min-h-[40px]">
            <Save className="mr-1.5 h-4 w-4" />
            Save storyboard
          </Button>
          <Button type="button" disabled={!canSpend || dirty || problems.some(Boolean)} onClick={() => openMake()} className="min-h-[40px]">
            {video.status === "done" || video.status === "failed" ? <RefreshCw className="mr-1.5 h-4 w-4" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
            {video.status === "done" ? "Make it again" : video.status === "failed" ? "Try again" : "Make the video"}
          </Button>
        </div>
      </div>

      <VideoCostModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={redoTitle}
        redo={Boolean(redo)}
        shotsToMake={redo ? runNeeds(video, redo).shots.filter((s) => s.status !== "done").length : toMake}
        totalShots={video.shots.length}
        estimate={estimate}
        alreadySpentUsd={alreadySpent}
        loading={estimating}
        error={estimateError}
        busy={starting}
        onConfirm={confirmMake}
      />
    </Card>
  );
}

function Toggle({ on, disabled, onChange }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold disabled:opacity-60 ${on ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "panel !p-0 !px-3 text-muted-foreground"}`}
    >
      {on ? "On" : "Off"}
    </button>
  );
}
