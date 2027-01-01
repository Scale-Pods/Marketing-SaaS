"use client";

import { useEffect, useRef, useState } from "react";
import { websiteDetailsFrom, type WebsiteDetails } from "@growth-os/shared";
import { readWebsiteAction } from "@/app/(app)/clients/website-action";
import { useJob } from "@/lib/use-job";

/** Reads a website in the background and hands over what was found, once. */
export function useWebsiteRead(brandId: string, onFound: (details: WebsiteDetails) => void) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { job } = useJob(jobId);
  const found = useRef(onFound);
  useEffect(() => {
    found.current = onFound;
  });

  useEffect(() => {
    if (!job || job.id !== jobId || (job.status !== "done" && job.status !== "failed" && job.status !== "canceled")) return;
    setJobId(null);
    const details = job.status === "done" ? websiteDetailsFrom(job.output_ref) : null;
    if (details) found.current(details);
    else setError(job.error_message ?? "The website could not be read. Please fill in the details yourself.");
  }, [job, jobId]);

  async function start(website: string) {
    setError(null);
    setStarting(true);
    const res = await readWebsiteAction({ brandId, website });
    setStarting(false);
    if (res.ok) setJobId(res.data.jobId);
    else setError(res.error.message);
  }

  const step = job?.id === jobId && typeof job?.progress?.label === "string" ? job.progress.label : null;
  return { start, reading: starting || jobId !== null, step: step ?? "Opening your website", error };
}
