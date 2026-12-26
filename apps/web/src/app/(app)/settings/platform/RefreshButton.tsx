"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/Button";

export function RefreshButton() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  return (
    <Button variant="ghost" disabled={isPending} onClick={() => startTransition(() => router.refresh())} className="min-h-[36px] text-xs">
      <RotateCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} /> Check again
    </Button>
  );
}
