export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export interface VideoShotDraft {
  idx: number;
  seconds: 4 | 6 | 8;
  description: string;
  onScreenText: string;
}

export async function startStoryboard(_input: {
  brandId: string;
  videoType: string;
  topic: string;
}): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function updateStoryboard(_input: {
  postCopy: string;
  shots: VideoShotDraft[];
  voiceover: boolean;
  voiceId: string;
  music: boolean;
}): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function estimateVideo(_input: {
  mode: "motion" | "ai_clips";
  shots: VideoShotDraft[];
}): Promise<PendingActionResult<{ credits: number; usd: number; inr: number }>> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function generateVideo(_input: {
  mode: "motion" | "ai_clips";
  generationStrategy: "shot_by_shot" | "all_at_once";
}): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function saveVideoToContent(
  _videoId: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
