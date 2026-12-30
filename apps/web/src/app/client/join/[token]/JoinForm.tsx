"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptClientInviteAction } from "./actions";
import { Button } from "@/components/ui/Button";

export function JoinForm({ token }: { token: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const accept = () =>
    startTransition(async () => {
      setError(null);
      const res = await acceptClientInviteAction({ token });
      if (!res.ok) return setError(res.error.message);
      router.push("/client");
    });

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="button" loading={isPending} onClick={accept} className="min-h-[40px] text-sm">
        Accept invitation
      </Button>
    </div>
  );
}
