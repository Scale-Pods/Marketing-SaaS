/**
 * What making something looks like, step by step: shown before anyone says yes, and followed live while it is made.
 * Shared by the screens and the worker. Pure rules, no database.
 */
import { creditsText } from "./money";
import type { CreateFormat } from "./create";

/** What a running job reports: a percentage, or how many of its parts are done (and how far into the next one). */
export interface JobProgressReport {
  percent?: number;
  label?: string;
  done?: number;
  total?: number;
  /** How far into the next part, 0 to 1. */
  part?: number;
  stage?: string;
}

export type StepId = "brief" | "picture" | "outline" | "draw" | "animate" | "join" | "scenes" | "voice" | "music" | "film" | "design";

export interface MakingStep {
  id: StepId;
  label: string;
  /** About how long it takes, in seconds. */
  seconds: number;
  /** What it costs, in words. */
  cost: string;
}

/** Measured on the live worker: drawing and moving one slide takes most of a minute. */
export const SECONDS_PER_MOVING_SLIDE = 50;
const SECONDS_PER_STILL_SLIDE = 5;
export const SECONDS_PER_FILMED_SCENE = 90;

export interface MakingOptions {
  slides?: number;
  scenes?: number;
  /** For one picture or several, of a picture post. */
  pictureCredits?: number;
  /** The picture gets a headline and logo set on top. */
  designed?: boolean;
  /** For a voice and music over moving slides. */
  soundCredits?: number;
}

/** The steps that follow one press of the button. Filmed videos stop after their scenes: filming is asked separately. */
export function makingSteps(format: CreateFormat, o: MakingOptions = {}): MakingStep[] {
  const slides = o.slides ?? 5;
  switch (format) {
    case "picture":
      return [
        { id: "brief", label: o.designed ? "Write the post and the headline" : "Write the post", seconds: 15, cost: creditsText(1) },
        { id: "picture", label: "Make the picture", seconds: 45, cost: o.pictureCredits !== undefined ? creditsText(o.pictureCredits) : "the price of the picture" },
        ...(o.designed ? [{ id: "design" as const, label: "Set the headline and your logo on it", seconds: 10, cost: "free" }] : []),
      ];
    case "slides":
      return [
        { id: "outline", label: "Write the slides", seconds: 15, cost: creditsText(1) },
        { id: "draw", label: `Draw the ${slides} slides`, seconds: slides * SECONDS_PER_STILL_SLIDE, cost: "free" },
      ];
    case "motion":
      return [
        { id: "outline", label: "Write the slides", seconds: 15, cost: creditsText(1) },
        { id: "animate", label: `Draw and move the ${slides} slides`, seconds: slides * SECONDS_PER_MOVING_SLIDE, cost: o.soundCredits ? creditsText(o.soundCredits) : "free" },
        { id: "join", label: "Join them into one video", seconds: 20, cost: "free" },
      ];
    case "video":
      return [{ id: "scenes", label: "Write the scenes", seconds: 20, cost: creditsText(1) }];
  }
}

/** The steps of filming written scenes. */
export function filmingSteps(o: { scenes: number; credits: number; voiceover: boolean; music: boolean }): MakingStep[] {
  return [
    ...(o.voiceover ? [{ id: "voice" as const, label: "Record the voice", seconds: 20, cost: "included" }] : []),
    ...(o.music ? [{ id: "music" as const, label: "Make the music", seconds: 30, cost: "included" }] : []),
    { id: "film", label: `Film the ${o.scenes} scenes`, seconds: o.scenes * SECONDS_PER_FILMED_SCENE, cost: creditsText(o.credits) },
    { id: "join", label: "Join them, with your logo and words", seconds: 45, cost: "free" },
  ];
}

export const totalSecondsOf = (steps: readonly MakingStep[]): number => steps.reduce((n, s) => n + s.seconds, 0);

/** "about 40 seconds", "about 4 min". */
export const aboutTime = (seconds: number): string => (seconds < 60 ? `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds` : `about ${Math.max(1, Math.round(seconds / 60))} min`);

/** Which step the running job is on. */
export function stepOf(kind: string, stage: string | undefined): StepId | null {
  switch (kind) {
    case "studio.brief":
      return "brief";
    case "studio.generate":
      return stage === "design" ? "design" : "picture";
    case "carousel.outline":
      return "outline";
    case "carousel.render":
      return "draw";
    case "video.storyboard":
      return "scenes";
    case "video.motion":
      return stage === "joining" || stage === "voiceover" || stage === "music" ? "join" : "animate";
    case "video.generate":
      return stage === "voiceover" ? "voice" : stage === "music" ? "music" : stage === "joining" ? "join" : "film";
    default:
      return null;
  }
}

/** How far a job is, 0 to 100, from whatever it reports. */
export function jobPercent(p: JobProgressReport | null | undefined): number {
  if (!p) return 0;
  if (typeof p.percent === "number") return Math.min(100, Math.max(0, p.percent));
  if (!p.total) return 0;
  const part = Math.min(1, Math.max(0, p.part ?? 0));
  return Math.min(100, Math.max(0, Math.round((((p.done ?? 0) + part) / p.total) * 100)));
}

/** What is happening right now, in words, such as "Slide 3 of 5". Null when the job says nothing. */
export function progressText(kind: string, p: JobProgressReport | null | undefined): string | null {
  if (!p) return null;
  if (p.label) return p.label;
  if (p.stage === "joining") return "Joining everything into one video";
  if (p.stage === "voiceover") return "Recording the voice";
  if (p.stage === "music") return "Making the music";
  if (p.stage === "pdf") return "Putting the PDF together";
  if (p.stage === "design") return "Setting the words";
  if (!p.total) return null;
  const at = Math.min(p.total, (p.done ?? 0) + 1);
  const unit = kind === "video.generate" ? "Scene" : kind === "studio.generate" ? "Picture" : "Slide";
  return (p.done ?? 0) >= p.total ? `${unit} ${p.total} of ${p.total} done` : `${unit} ${at} of ${p.total}`;
}

/** Seconds left of a job, from how fast it has gone so far; from the usual time until it has gone far enough to tell. */
export function secondsLeft(elapsed: number, percent: number, usual: number): number {
  if (percent >= 15 && elapsed > 0) return Math.max(0, Math.round((elapsed / percent) * (100 - percent)));
  return Math.max(0, Math.round(usual - elapsed));
}
