"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { useJob } from "@/lib/use-job";

/** One draft the AI is writing, above the blog list. When it is ready the list reloads; when it failed, it says so. */
export function BlogWriting({ jobId, topic, failed }: { jobId: string; topic: string; failed: boolean }) {
  const router = useRouter();
  const { finished } = useJob(failed ? null : jobId);
  useEffect(() => {
    if (finished) router.refresh();
  }, [finished, router]);

  return (
    <Link href={`/blog/draft?job=${jobId}`} className="panel flex items-center gap-2 !p-3 text-sm text-foreground">
      {failed ? <AlertCircle className="h-4 w-4 shrink-0 text-destructive" /> : <Spinner className="h-4 w-4 shrink-0 text-primary" />}
      <span className="truncate">{failed ? `Could not be written: ${topic}` : `Being written: ${topic}`}</span>
      {failed && <span className="ml-auto shrink-0 text-xs font-semibold text-primary">See why and try again</span>}
    </Link>
  );
}
