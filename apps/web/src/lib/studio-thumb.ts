import type { StudioJob } from "@growth-os/db";

/** The small picture that stands for a studio post in a list. Used by pages on the server and lists in the browser. */
export const thumbPath = (job: StudioJob) => job.outputs?.[0]?.thumb_path ?? job.outputs?.[0]?.path ?? job.slides?.find((s) => s.output)?.output?.thumb_path ?? job.slides?.find((s) => s.output)?.output?.path;
