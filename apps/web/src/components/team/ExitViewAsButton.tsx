"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { stopViewAsAction } from "@/app/(app)/settings/team/actions";

export function ExitViewAsButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await stopViewAsAction({});
          router.refresh();
        })
      }
      className="rounded-lg border border-amber-500/60 bg-background px-3 py-1 text-xs font-semibold text-foreground hover:bg-fill-tertiary disabled:opacity-50"
    >
      {pending ? "Exiting…" : "Exit preview"}
    </button>
  );
}
