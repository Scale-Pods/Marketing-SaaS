import { BackgroundVideos } from "@/components/BackgroundVideos";

const CLIPS = ["horses", "city", "bird", "bridge", "glacier", "light"];

/** The moving background of the sign-in screens. The panel is only on large screens, so a phone downloads nothing. */
export function AuthVideos() {
  return <BackgroundVideos dir="/auth-videos" clips={CLIPS} storageKey="auth-video" playFrom={1024} />;
}
