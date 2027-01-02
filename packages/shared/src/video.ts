/**
 * Video Studio rules shared by the screens, the API, the worker and the tests (safe in the browser).
 *
 * Two ways to make a video:
 *  - motion graphics: the carousel slides, animated and joined into one video (no AI, no cost)
 *  - AI clips: Google's Gemini Omni video model makes each shot (paid, metered, with a hard per-video ceiling)
 *
 * The video model is good at cinematic footage and bad at lettering, logos and numbers. So the model never draws words:
 * on-screen text and the logo are burned in afterwards by ffmpeg, where they are exact.
 */
import { USD_TO_INR } from "./money";
import { COST_CAPS, CREDIT_DEFAULTS } from "./constants";

// ---- engines, resolutions, prices -----------------------------------------------------------------------------

export const VIDEO_ENGINES = ["gemini-omni-1.2-flash"] as const;
export type VideoEngine = (typeof VIDEO_ENGINES)[number];
export const VIDEO_RESOLUTIONS = ["720p", "1080p", "4k"] as const;
export type VideoResolution = (typeof VIDEO_RESOLUTIONS)[number];
export const VIDEO_RATIOS = ["9:16", "16:9"] as const;
export type VideoRatio = (typeof VIDEO_RATIOS)[number];
export const SHOT_SECONDS = [4, 6, 8] as const;
export type ShotSeconds = (typeof SHOT_SECONDS)[number];
export const MAX_SHOTS = 6;
export const DEFAULT_ENGINE: VideoEngine = "gemini-omni-1.2-flash";
export const DEFAULT_RESOLUTION: VideoResolution = "720p";

export const ENGINE_LABEL: Record<VideoEngine, string> = {
  "gemini-omni-1.2-flash": "Gemini Omni Flash",
};
export const ENGINE_BLURB: Record<VideoEngine, string> = {
  "gemini-omni-1.2-flash": "Google's current video model: cinematic footage with its own sound. 1080p and 4K are upscaled from 720p.",
};

/**
 * USD per second of video by engine and resolution, from Google's price page (billed by output tokens: about 5,792
 * tokens per second of 720p video at USD 12 per million). The same numbers are seeded into `ai_cost_table` (as
 * "<engine>@<resolution>"), which is what the worker bills from. `null` = not offered.
 */
export const VIDEO_PRICE_PER_SECOND: Record<VideoEngine, Record<VideoResolution, number | null>> = {
  "gemini-omni-1.2-flash": { "720p": 0.07, "1080p": 0.105, "4k": 0.21 },
};

/** The cost-table id for an engine at a resolution. */
export function videoCostModel(engine: VideoEngine, resolution: VideoResolution): string {
  return `${engine}@${resolution}`;
}

/** A flat charge for the music bed, and a small allowance for the spoken voiceover (token priced, a fraction of a cent). */
export const MUSIC_COST_USD = 0.04;
export const VOICEOVER_ALLOWANCE_USD = 0.02;
/** Rough working times, for the estimates on screen only: one shot, and the final join. */
export const SHOT_MAKE_SECONDS = 90;
export const ASSEMBLY_MAKE_SECONDS = 45;

/**
 * The storyboard in a new order. `order` lists the shot numbers to keep, first to last; a shot left out is removed.
 * Each shot keeps its own number, so a clip that was already made stays with its scene.
 */
export function arrangeShots<T extends { idx: number }>(shots: T[], order: number[] | undefined): T[] {
  if (!order) return shots;
  if (order.length === 0) throw new Error("A video needs at least one shot.");
  const left = new Map(shots.map((s) => [s.idx, s]));
  return order.map((idx) => {
    const shot = left.get(idx);
    if (!shot) throw new Error("That shot does not exist.");
    left.delete(idx);
    return shot;
  });
}

/** A single video can never cost more than this in AI spend. Enforced by the server, not only the screen. */
export const VIDEO_CEILING_USD = COST_CAPS.JOB_USD_VIDEO;
/** Courtesy conversion for display only: every real charge is in USD. */
export { USD_TO_INR };

export function ratePerSecond(engine: VideoEngine, resolution: VideoResolution): number | null {
  return VIDEO_PRICE_PER_SECOND[engine]?.[resolution] ?? null;
}

export interface ShotLike {
  seconds: number;
  /** Set once a shot has been made (and paid for). */
  status?: string;
}

export interface VideoEstimate {
  /** Seconds that still have to be made (finished shots are reused for free). */
  secondsToMake: number;
  clipsUsd: number;
  audioUsd: number;
  totalUsd: number;
  credits: number;
  inr: number;
  /** True when this run would push the whole video over the ceiling. */
  overCeiling: boolean;
  /** Rough minutes the run takes, for the "about N min" wording. */
  minutes: number;
}

export function usdToVideoCredits(usd: number): number {
  return usd <= 0 ? 0 : Math.max(1, Math.ceil(usd * CREDIT_DEFAULTS.CREDITS_PER_USD));
}

/**
 * What a run would cost. Shots already `done` are free (they were paid for when they were made). `alreadySpentUsd` is what
 * the earlier runs of this same video cost, so the ceiling applies to the whole video, not just this run.
 */
export function estimateVideo(a: {
  engine: VideoEngine;
  resolution: VideoResolution;
  shots: ShotLike[];
  voiceover: boolean;
  music: boolean;
  alreadySpentUsd?: number;
  audioAlreadyMade?: boolean;
  /** The price per second from the database's cost table (it can change without a deploy). Defaults to the built-in table. */
  rateOverride?: number;
}): VideoEstimate {
  const rate = a.rateOverride ?? ratePerSecond(a.engine, a.resolution) ?? 0;
  const todo = a.shots.filter((s) => s.status !== "done");
  const secondsToMake = todo.reduce((n, s) => n + s.seconds, 0);
  const clipsUsd = round(secondsToMake * rate);
  const audioUsd = a.audioAlreadyMade ? 0 : round((a.voiceover ? VOICEOVER_ALLOWANCE_USD : 0) + (a.music ? MUSIC_COST_USD : 0));
  const totalUsd = round(clipsUsd + audioUsd);
  return {
    secondsToMake,
    clipsUsd,
    audioUsd,
    totalUsd,
    credits: usdToVideoCredits(totalUsd),
    inr: Math.round(totalUsd * USD_TO_INR * 100) / 100,
    overCeiling: round((a.alreadySpentUsd ?? 0) + totalUsd) > VIDEO_CEILING_USD,
    minutes: Math.max(1, Math.ceil((todo.length * SHOT_MAKE_SECONDS + ASSEMBLY_MAKE_SECONDS) / 60)),
  };
}

function round(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

// ---- voices (Google's own descriptions) -----------------------------------------------------------------------------

export interface VoiceOption {
  id: string;
  tone: string;
  recommended?: boolean;
}
export const VOICES: readonly VoiceOption[] = [
  { id: "Charon", tone: "Informative", recommended: true },
  { id: "Rasalgethi", tone: "Informative", recommended: true },
  { id: "Sadaltager", tone: "Knowledgeable", recommended: true },
  { id: "Schedar", tone: "Even", recommended: true },
  { id: "Alnilam", tone: "Firm", recommended: true },
  { id: "Gacrux", tone: "Mature", recommended: true },
  { id: "Iapetus", tone: "Clear" },
  { id: "Erinome", tone: "Clear" },
  { id: "Kore", tone: "Firm" },
  { id: "Orus", tone: "Firm" },
  { id: "Sulafat", tone: "Warm" },
  { id: "Achird", tone: "Friendly" },
  { id: "Algieba", tone: "Smooth" },
  { id: "Despina", tone: "Smooth" },
  { id: "Vindemiatrix", tone: "Gentle" },
  { id: "Achernar", tone: "Soft" },
  { id: "Enceladus", tone: "Breathy" },
  { id: "Aoede", tone: "Breezy" },
  { id: "Callirrhoe", tone: "Easy-going" },
  { id: "Umbriel", tone: "Easy-going" },
  { id: "Zubenelgenubi", tone: "Casual" },
  { id: "Algenib", tone: "Gravelly" },
  { id: "Zephyr", tone: "Bright" },
  { id: "Autonoe", tone: "Bright" },
  { id: "Puck", tone: "Upbeat" },
  { id: "Laomedeia", tone: "Upbeat" },
  { id: "Sadachbia", tone: "Lively" },
  { id: "Fenrir", tone: "Excitable" },
  { id: "Leda", tone: "Youthful" },
  { id: "Pulcherrima", tone: "Forward" },
];
export const DEFAULT_VOICE = "Charon";
export function isVoice(id: string): boolean {
  return VOICES.some((v) => v.id === id);
}

// ---- brand colour as words (Veo understands colour names, not hex codes) ---------------------------------------------

/** A plain colour name for a hex code, so a brand's palette can steer the colour grade of generated footage. */
export function colorName(hex: string): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex ?? "").trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 0.08) return l < 0.15 ? "near-black" : l > 0.88 ? "off-white" : l < 0.4 ? "charcoal grey" : "soft grey";
  const s = d / (1 - Math.abs(2 * l - 1));
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  const tone = l < 0.25 ? "deep " : l > 0.72 ? "pale " : s < 0.3 ? "muted " : "";
  const name =
    hue < 15 || hue >= 345 ? "red" : hue < 40 ? "orange" : hue < 65 ? "amber" : hue < 90 ? "lime green" : hue < 160 ? "green" : hue < 195 ? "teal" : hue < 255 ? "blue" : hue < 285 ? "violet" : hue < 345 ? "magenta" : "red";
  return `${tone}${name}`;
}

/** The colour-grade sentence appended to every shot, built from the brand's own palette (never a fixed one). */
export function gradeLine(colors: { background?: string; primary?: string; secondary?: string }): string {
  const bg = colorName(colors.background ?? "");
  const accent = colorName(colors.primary ?? "") ?? colorName(colors.secondary ?? "");
  const parts = [
    bg ? `${bg} shadows and backgrounds` : "",
    accent ? `${accent} as the one accent colour in light, props and surfaces` : "",
  ].filter(Boolean);
  return `Colour grade: ${parts.length ? parts.join(", with ") + "; " : ""}restrained and premium, never oversaturated or candy-coloured.`;
}

// ---- video types ------------------------------------------------------------------------------------------------------

const NO_TEXT = "on-screen text, captions, subtitles, signage, logos, watermarks, readable UI, charts, dashboards, spreadsheets, gibberish lettering";

export interface VideoType {
  id: string;
  label: string;
  bestFor: string;
  /** The narrative arc the storyboard is written against (what makes N shots a story, not N unrelated clips). */
  arc: string;
  /** Cinematography direction added to every shot by code. Camera, lens, composition and light. Never a subject. */
  direction: string;
  avoid: string;
  defaultEngine: VideoEngine;
  defaultShots: number;
  defaultSeconds: ShotSeconds;
  wantsVoiceover: boolean;
}

export const VIDEO_TYPES: readonly VideoType[] = [
  {
    id: "problem-fix",
    label: "Problem to fix",
    bestFor: "The mess of the old way, then the calm of the new one",
    arc: "A two-act contrast. The opening shots show the friction of the manual way: visible strain, clutter, lateness, repetition. The final shot flips it: the same environment, now composed, quiet and in control. The turn must be clear from the pictures alone.",
    direction:
      "Cinematography: handheld with subtle instability in the problem shots, locked-off on a slow push-in for the resolution shot. Composition: medium and close shots, subject off-centre. Lens: 35mm, shallow depth of field. Ambiance: harsh overhead light in the problem beats, soft directional window light in the resolution beat.",
    avoid: `${NO_TEXT}, stock-photo smiling, thumbs up, handshakes, cartoon, 3D render, lens flares`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 6,
    wantsVoiceover: true,
  },
  {
    id: "ops-broll",
    label: "Workplace b-roll",
    bestFor: "Credible footage behind a strong caption",
    arc: "A loose observational sequence of real work happening: no story beats, just texture. Each shot is a different angle on the same working environment, building from wide context to close detail.",
    direction:
      "Cinematography: slow dolly and gentle tracking moves, never static. Composition: wide establishing, then medium, then close on hands and surfaces. Lens: 35mm and 50mm, shallow depth of field. Ambiance: real daylight, mixed practical lighting. Documentary realism, unposed.",
    avoid: `${NO_TEXT}, posed corporate stock footage, forced smiles, boardroom applause, cartoon, 3D render`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 4,
    wantsVoiceover: true,
  },
  {
    id: "data-flow",
    label: "Abstract flow",
    bestFor: "Explaining an idea with no people and no text",
    arc: "An abstract visual metaphor for work moving through a system: scattered and chaotic at the start, resolving into ordered, directional flow by the end. Purely visual: no literal objects, no people.",
    direction:
      "Cinematography: slow continuous camera drift and gentle orbit. Composition: full-frame abstraction with real depth layers. Lens: macro and wide-angle, heavy foreground bokeh. Subject matter: light trails, particulate motion, fine geometric line-work, luminous nodes connecting through dark space. Ambiance: dark field, controlled bloom, one dominant light source.",
    avoid: `${NO_TEXT}, people, hands, faces, recognisable products, cartoon, cheesy hologram interfaces, rainbow neon, glitch effects`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 4,
    wantsVoiceover: true,
  },
  {
    id: "founder-pov",
    label: "First-person view",
    bestFor: "Personal-voice posts without a consistent face",
    arc: "A first-person sequence through one continuous moment of work: what the viewer would see if they were doing it themselves. Shots progress through a single task rather than jumping locations.",
    direction:
      "Cinematography: point-of-view and over-the-shoulder framing, subtle handheld movement, camera at eye level. Composition: hands and forearms in frame, the environment beyond them soft. Lens: 28mm wide, shallow depth of field. Ambiance: early-morning or late-evening directional light, warm lamp against cool ambient. Faces are out of frame or turned away throughout.",
    avoid: `${NO_TEXT}, direct-to-camera faces, identifiable portraits, stock-photo posing, cartoon, 3D render`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 4,
    wantsVoiceover: true,
  },
  {
    id: "macro-detail",
    label: "Macro detail",
    bestFor: "A premium pattern-break that stops the scroll",
    arc: "A series of extreme close-ups on the physical texture of work: keys, paper, glass, metal, dust in light. Abstract enough to be unplaceable, concrete enough to feel real. Each shot is a different material.",
    direction:
      "Cinematography: very slow push-in and lateral drift, almost still. Composition: extreme macro filling the frame, razor-thin plane of focus. Lens: macro, dramatic raking light across the surface. Ambiance: dark surround, single hard light source, visible dust motes.",
    avoid: `${NO_TEXT}, whole objects, wide shots, people, faces, cartoon, 3D render, plastic-looking CGI`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 4,
    wantsVoiceover: false,
  },
  {
    id: "transformation",
    label: "Time-lapse change",
    bestFor: "Showing scale: effort by hand against what runs itself",
    arc: "One environment compressed over time: accumulating mess and motion in the early shots, then the same frame settled and orderly. The camera position stays broadly the same so the change is the subject.",
    direction:
      "Cinematography: locked-off tripod framing with time-lapse motion inside the frame, subtle parallax only. Composition: consistent wide-to-medium framing across shots so the space is recognisably the same. Lens: 35mm, deep focus. Ambiance: light shifting across the scene as time passes, from cold overhead to warm low-angle.",
    avoid: `${NO_TEXT}, wild camera moves, location changes between shots, people looking at camera, cartoon, 3D render`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 6,
    wantsVoiceover: true,
  },
  {
    id: "hook-cut",
    label: "Cinematic hook",
    bestFor: "A short, high-impact scroll-stopper",
    arc: "One or two dramatic shots with a single striking image and nothing else, built to arrest attention in the first half-second, not to explain anything. The caption does the explaining.",
    direction:
      "Cinematography: bold decisive camera move: a fast push-in, a sharp crane rise, or a hard tracking move. Composition: strong central or rule-of-thirds framing with real negative space. Lens: anamorphic feel, shallow depth of field. Ambiance: high contrast, one strong light source.",
    avoid: `${NO_TEXT}, rapid strobing cuts, shaky cam, cartoon, 3D render, cheap action-trailer clichés, lens flares`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 2,
    defaultSeconds: 4,
    wantsVoiceover: false,
  },
  {
    id: "product-in-context",
    label: "Product in context",
    bestFor: "Implying the software or product without faking the screen",
    arc: "A device or product present in a real setting, treated as an object in a scene rather than a screenshot. Shots move from the room, to the desk, to the glow of the object; any interface stays out of focus.",
    direction:
      "Cinematography: slow dolly-in past foreground objects toward the product. Composition: the screen or label is present but never the focal plane, deliberately defocused. Lens: 50mm, very shallow depth of field, its glow as a practical light source on nearby surfaces.",
    avoid: `${NO_TEXT}, sharp readable interfaces, fake dashboards, charts, app screenshots, cartoon, 3D render, floating holograms`,
    defaultEngine: "gemini-omni-1.2-flash",
    defaultShots: 3,
    defaultSeconds: 4,
    wantsVoiceover: true,
  },
];

export function getVideoType(id: string | null | undefined): VideoType | null {
  return VIDEO_TYPES.find((t) => t.id === id) ?? null;
}

// ---- shots: what the model may write, and what we refuse ----------------------------------------------------------------

export const SHOT_PROMPT_MIN = 60;
export const SHOT_PROMPT_MAX = 700;
export const ON_SCREEN_TEXT_MAX = 60;

/** Words that mean the writer is asking the video model for lettering, logos or dialogue (it cannot spell). */
const ASKS_FOR_WORDS = /["“”]|\b(?:text|caption|subtitle|title card|lettering|headline|logo|watermark|slogan|sign reading|sign that says|says|reads|reading|spelled?|dialogue|speaks|says to camera)\b/i;
/** Template placeholders and filler that should never reach a paid generation. */
const PLACEHOLDER = /\[[^\]]*\]|\{[^}]*\}|<[^>]*>|lorem ipsum|\bTBD\b|\bTODO\b|insert (?:here|text)|your (?:brand|company|product) here/i;

/** First problem with a shot description, or null when it is fine to send to the video model. */
export function shotProblem(prompt: string): string | null {
  const p = (prompt ?? "").trim();
  if (p.length < SHOT_PROMPT_MIN) return `A shot description needs at least ${SHOT_PROMPT_MIN} characters so the footage is specific.`;
  if (p.length > SHOT_PROMPT_MAX) return `A shot description can be at most ${SHOT_PROMPT_MAX} characters.`;
  if (PLACEHOLDER.test(p)) return "A shot description still contains a placeholder. Replace it with what the camera sees.";
  if (/^\s*[{[]/.test(p)) return "Write a shot as one plain paragraph, not JSON.";
  if (ASKS_FOR_WORDS.test(p)) return "A shot cannot ask for words, logos or dialogue in the picture. Put words in the on-screen text instead.";
  return null;
}

export interface ShotDraft {
  seconds: ShotSeconds;
  prompt: string;
  on_screen_text: string;
}

/** Check a whole storyboard. Returns the first problem, naming the shot, or null. */
export function storyboardProblem(shots: unknown): string | null {
  if (!Array.isArray(shots) || shots.length < 1 || shots.length > MAX_SHOTS) return `A video has 1 to ${MAX_SHOTS} shots.`;
  for (const [i, raw] of shots.entries()) {
    const s = (raw ?? {}) as Partial<ShotDraft>;
    if (!(SHOT_SECONDS as readonly number[]).includes(Number(s.seconds))) return `Shot ${i + 1}: the length must be 4, 6 or 8 seconds.`;
    const p = shotProblem(String(s.prompt ?? ""));
    if (p) return `Shot ${i + 1}: ${p}`;
    if (String(s.on_screen_text ?? "").length > ON_SCREEN_TEXT_MAX) return `Shot ${i + 1}: on-screen text can be at most ${ON_SCREEN_TEXT_MAX} characters.`;
  }
  return null;
}

/** The final prompt for one shot: the writer's scene + the type's direction + the brand's grade, added by code. */
export function buildShotPrompt(a: { scene: string; type: VideoType; colors: { background?: string; primary?: string; secondary?: string } }): { prompt: string; negative: string } {
  return { prompt: `${a.scene.replace(/\s+/g, " ").trim()} ${a.type.direction} ${gradeLine(a.colors)}`, negative: a.type.avoid };
}

export function totalSeconds(shots: { seconds: number }[]): number {
  return shots.reduce((n, s) => n + s.seconds, 0);
}

// ---- redoing one part of a finished video -------------------------------------------------------------------------
/** One part of a finished video that can be made again on its own. */
export type VideoRedo = { shot: number } | { audio: "voice" | "music" };

/** A single part can only be redone once every shot exists. */
export function allShotsMade(v: { shots: { status: string }[] }): boolean {
  return v.shots.length > 0 && v.shots.every((s) => s.status === "done");
}

/** What a run will really make, and so charge for: missing shots and recordings, plus the one part being redone. */
export function runNeeds(
  v: {
    shots: { idx: number; seconds: number; status: string }[];
    voiceover: boolean;
    voice_script: string | null;
    music: boolean;
    audio: { voice_path?: string; music_path?: string };
  },
  redo?: VideoRedo,
): { shots: { seconds: number; status: string }[]; voiceover: boolean; music: boolean } {
  const shot = redo && "shot" in redo ? redo.shot : null;
  const audio = redo && "audio" in redo ? redo.audio : null;
  return {
    shots: v.shots.map((s) => ({ seconds: s.seconds, status: s.idx === shot ? "pending" : s.status })),
    voiceover: v.voiceover && Boolean(v.voice_script) && (!v.audio.voice_path || audio === "voice"),
    music: v.music && (!v.audio.music_path || audio === "music"),
  };
}
