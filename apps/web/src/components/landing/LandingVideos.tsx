import { BackgroundVideos } from "@/components/BackgroundVideos";

// Free clips from Pixabay (Content License: free commercial use, no credit needed). Their Pixabay ids, in order:
// 380298, 373724, 309178, 380287, 218646, 218065.
const CLIPS = ["fibre", "peaks", "wave", "bokeh", "forest", "ripple"];

/** The moving background behind the landing page headline. Phones get the still image only, to spare their data. */
export function LandingVideos() {
  return <BackgroundVideos dir="/landing-videos" clips={CLIPS} storageKey="landing-video" playFrom={768} stillOnNarrow />;
}
