"use client";

import { useRouter } from "next/navigation";
import { ActionCard } from "@/components/ask/ActionCard";
import type { ChatCard } from "@/components/ask/types";

export function StepView({ card, elsewhere, byApp }: { card: ChatCard; elsewhere: string | null; byApp: string | null }) {
  const router = useRouter();
  // The button works in the workspace that is open, so this one has to be opened first.
  if (elsewhere) return <p className="panel max-w-xl !p-4 text-sm text-muted-foreground">This step is for <strong className="text-foreground">{elsewhere}</strong>. Switch to that workspace at the top left, then open the link again.</p>;
  return (
    <div className="space-y-3">
      <ActionCard card={card} onSay={() => router.push("/ask")} />
      <p className="max-w-xl text-xs text-muted-foreground">{byApp ? `${byApp} carried this out after you said yes there.` : "After this you can go back to your AI app and carry on there."}</p>
    </div>
  );
}
