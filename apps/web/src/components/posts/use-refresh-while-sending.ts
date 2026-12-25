"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { PostView } from "./types";

/** While a post is on its way out, look again every few seconds (for two minutes at most) so its result shows. */
export function useRefreshWhileSending(posts: PostView[]) {
  const router = useRouter();
  const sending = posts
    .filter((p) => p.status === "publishing" || (p.status === "scheduled" && p.scheduledFor && Date.parse(p.scheduledFor) <= Date.now()))
    .map((p) => p.id)
    .join();
  useEffect(() => {
    if (!sending) return;
    let tries = 0;
    const timer = setInterval(() => {
      router.refresh();
      if (++tries >= 24) clearInterval(timer);
    }, 5000);
    return () => clearInterval(timer);
  }, [sending, router]);
}
