import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@growth-os/shared";
import { googleMusicProvider, googleSpeechProvider, googleVideoProvider, type VideoDeps } from "@growth-os/ai";
import { buildGatewayDeps } from "../research/ai-deps";
import { fakeMusicProvider, fakeSpeechProvider, fakeVideoProvider } from "./fake-providers";
import type { Tools } from "./ffmpeg";

/**
 * Video, voice and music wired to the real ledger, usage table and price table.
 * A missing Google key refuses the run before any credits are reserved.
 * VIDEO_PROVIDER=fake makes free test files with ffmpeg instead; it is refused in production.
 */
export function buildVideoDeps(db: SupabaseClient, env: { NODE_ENV?: string; GOOGLE_AI_API_KEY?: string; VIDEO_PROVIDER?: string }, tools: Tools): VideoDeps {
  const base = buildGatewayDeps(db, env);
  const common = { ledger: base.ledger, usage: base.usage, costs: base.costs };
  if (env.VIDEO_PROVIDER === "fake") {
    if (env.NODE_ENV === "production") throw new Error("VIDEO_PROVIDER=fake is not allowed in production.");
    const video = fakeVideoProvider(tools);
    const speech = fakeSpeechProvider(tools);
    const music = fakeMusicProvider(tools);
    return { ...common, videoProviderFor: () => video, speechProviderFor: () => speech, musicProviderFor: () => music };
  }
  const key = env.GOOGLE_AI_API_KEY;
  const need = () => {
    if (!key) throw new AppError("INTERNAL_ERROR", "Video generation is not set up on this server yet. Nothing was charged.", 503);
    return key;
  };
  return {
    ...common,
    videoProviderFor: () => googleVideoProvider(need()),
    speechProviderFor: () => googleSpeechProvider(need()),
    musicProviderFor: () => googleMusicProvider(need()),
  };
}
