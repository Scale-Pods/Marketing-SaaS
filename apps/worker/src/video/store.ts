import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrandContext, PlatformVersion, StudioPlatformId } from "@growth-os/shared";
import { createRequest, type CreateRequest } from "../create/request";
import { supabaseStudioStore } from "../studio/store";

export interface VideoShotRow {
  idx: number;
  seconds: 4 | 6 | 8;
  /** What the camera sees, as written (and editable by the customer). */
  scene: string;
  /** The full prompt sent to the video model (scene + the type's direction + the brand's grade), rebuilt on every run. */
  prompt: string;
  negative: string;
  on_screen_text: string;
  status: "pending" | "generating" | "done" | "failed";
  clip_path?: string | null;
  /** The take being replaced, set aside by the database while a redo runs. It comes back if the redo fails. */
  previous_clip_path?: string | null;
  cost_usd?: number | null;
  error?: string | null;
  /** When the worker began making this shot, so the screen can show how long is left. */
  started_at?: string | null;
}

export interface VideoRow {
  id: string;
  org_id: string;
  brand_id: string;
  job_id: string | null;
  status: "drafting" | "draft_ready" | "generating" | "done" | "failed";
  mode: "motion" | "clips";
  video_type: string;
  topic: string;
  platform: StudioPlatformId;
  /** The other platforms it is made for. */
  versions: PlatformVersion[];
  aspect_ratio: "9:16" | "16:9" | "4:5" | "1:1";
  engine: "gemini-omni-1.2-flash" | null;
  resolution: "720p" | "1080p" | "4k" | null;
  carousel_job_id: string | null;
  shots: VideoShotRow[];
  voiceover: boolean;
  voice_id: string | null;
  voice_script: string | null;
  music: boolean;
  music_prompt: string | null;
  audio: { voice_path?: string; music_path?: string; music_ext?: "wav" | "mp3"; previous_voice_path?: string; previous_music_path?: string };
  outputs: Record<string, unknown>;
  estimated_usd: number;
  cost_usd: number;
  cost_credits: number;
  created_by: string | null;
}

export interface VideoOutputs {
  video_path: string;
  thumb_path: string;
  seconds: number;
  width: number;
  height: number;
}

export interface CarouselForVideo {
  id: string;
  org_id: string;
  brand_id: string;
  outline: unknown[];
  aspect_ratio: "4:5" | "1:1";
}

/** Storage for the video handlers. Service role, and every query is filtered by workspace. */
export interface VideoStore {
  getByJob(jobId: string, orgId: string): Promise<VideoRow | null>;
  loadBrandContext(orgId: string, brandId: string): Promise<BrandContext>;
  /** What was asked for on the Create screen, when the video came from there. */
  request(v: VideoRow): Promise<CreateRequest | null>;
  logoKey(orgId: string, brandId: string): Promise<string | null>;
  carousel(id: string, orgId: string): Promise<CarouselForVideo | null>;
  saveStoryboard(id: string, orgId: string, s: { shots: VideoShotRow[]; copy: { title: string; body?: string; hashtags?: string[] }; versions: PlatformVersion[]; voiceScript: string; musicPrompt: string }): Promise<void>;
  saveShots(id: string, orgId: string, shots: VideoShotRow[]): Promise<void>;
  saveAudio(id: string, orgId: string, audio: VideoRow["audio"]): Promise<void>;
  progress(id: string, orgId: string, p: { done: number; total: number; stage: string }): Promise<void>;
  /** Add what this run cost to the video's running total (used for the per-video ceiling). */
  addSpend(id: string, orgId: string, usd: number, credits: number): Promise<void>;
  finish(id: string, orgId: string, outputs: VideoOutputs): Promise<void>;
  fail(id: string, orgId: string, message: string): Promise<void>;
}

const COLS =
  "id, org_id, brand_id, job_id, status, mode, video_type, topic, platform, versions, aspect_ratio, engine, resolution, carousel_job_id, shots, voiceover, voice_id, voice_script, music, music_prompt, audio, outputs, estimated_usd, cost_usd, cost_credits, created_by";

function must(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseVideoStore(db: SupabaseClient): VideoStore {
  const studio = supabaseStudioStore(db);
  return {
    request: (v) => createRequest(db, v.org_id, "video_job_id", v.id),
    async getByJob(jobId, orgId) {
      const { data, error } = await db.from("video_jobs").select(COLS).eq("job_id", jobId).eq("org_id", orgId).maybeSingle();
      must(error, "load video");
      if (!data) return null;
      return { ...data, estimated_usd: Number(data.estimated_usd), cost_usd: Number(data.cost_usd) } as VideoRow;
    },
    loadBrandContext: (o, b) => studio.loadBrandContext(o, b),
    logoKey: (o, b) => studio.logoKey(o, b),
    async carousel(id, orgId) {
      const { data, error } = await db.from("carousel_jobs").select("id, org_id, brand_id, outline, aspect_ratio").eq("id", id).eq("org_id", orgId).maybeSingle();
      must(error, "load carousel");
      return (data as CarouselForVideo | null) ?? null;
    },
    async saveStoryboard(id, orgId, s) {
      const { error } = await db
        .from("video_jobs")
        .update({ status: "draft_ready", shots: s.shots, copy: s.copy, versions: s.versions, voice_script: s.voiceScript || null, music_prompt: s.musicPrompt, error_message: null })
        .eq("id", id)
        .eq("org_id", orgId)
        .eq("status", "drafting");
      must(error, "save storyboard");
    },
    async saveShots(id, orgId, shots) {
      const { error } = await db.from("video_jobs").update({ shots }).eq("id", id).eq("org_id", orgId);
      must(error, "save shots");
    },
    async saveAudio(id, orgId, audio) {
      const { error } = await db.from("video_jobs").update({ audio }).eq("id", id).eq("org_id", orgId);
      must(error, "save audio");
    },
    async progress(id, orgId, p) {
      const { error } = await db.from("video_jobs").update({ progress: p }).eq("id", id).eq("org_id", orgId);
      must(error, "save progress");
    },
    async addSpend(id, orgId, usd, credits) {
      const { data, error } = await db.from("video_jobs").select("cost_usd, cost_credits").eq("id", id).eq("org_id", orgId).single();
      must(error, "read spend");
      const { error: e2 } = await db
        .from("video_jobs")
        .update({ cost_usd: Math.round((Number(data!.cost_usd) + usd) * 1e4) / 1e4, cost_credits: (data!.cost_credits ?? 0) + credits })
        .eq("id", id)
        .eq("org_id", orgId);
      must(e2, "save spend");
    },
    async finish(id, orgId, outputs) {
      const { error } = await db
        .from("video_jobs")
        .update({ status: "done", outputs, error_message: null, progress: { done: 1, total: 1, stage: "done" } })
        .eq("id", id)
        .eq("org_id", orgId);
      must(error, "finish video");
    },
    async fail(id, orgId, message) {
      const { error } = await db.from("video_jobs").update({ status: "failed", error_message: message.slice(0, 1000) }).eq("id", id).eq("org_id", orgId).in("status", ["drafting", "generating"]);
      must(error, "fail video");
    },
  };
}
