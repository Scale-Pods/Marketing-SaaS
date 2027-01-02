"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Brain, Plus, X } from "lucide-react";
import { addLessonAction, forgetLessonAction } from "@/app/(app)/create/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

export interface RememberedLesson {
  id: string;
  lesson: string;
  /** Typed by a person, or noticed from what they asked for. */
  source: "change" | "idea" | "review" | "added";
}

const FROM: Record<RememberedLesson["source"], string> = { change: "from a change you asked for", idea: "from what you said about ideas", review: "from a review note", added: "added by you" };

/** What Growth OS remembers about how this brand likes its posts. Everything written for the brand follows it. */
export function Remembered({ brandId, lessons, canEdit }: { brandId: string; lessons: RememberedLesson[]; canEdit: boolean }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState("");

  function run(action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>, done?: () => void) {
    startTransition(async () => {
      const res = await action();
      if (!res.ok) notify(res.error.message, "error");
      else {
        done?.();
        router.refresh();
      }
    });
  }

  return (
    <Card className="p-4">
      <details>
        <summary className="flex min-h-[32px] cursor-pointer items-center gap-2 text-xs font-semibold text-foreground">
          <Brain className="h-4 w-4 text-primary" /> What Growth OS remembers ({lessons.length})
        </summary>
        <div className="mt-3 space-y-3">
          {lessons.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nothing yet. It learns from the changes you ask for, and every later post follows what it learned.</p>
          ) : (
            <ul className="space-y-2">
              {lessons.map((l) => (
                <li key={l.id} className="panel flex items-center justify-between gap-3 !p-3">
                  <span className="min-w-0">
                    <span className="block text-xs text-foreground">{l.lesson}</span>
                    <span className="block text-[11px] text-muted-foreground">{FROM[l.source]}</span>
                  </span>
                  {canEdit && (
                    <button type="button" onClick={() => run(() => forgetLessonAction({ id: l.id }))} disabled={isPending} aria-label={`Forget: ${l.lesson}`} title="Forget this" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive disabled:opacity-50">
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEdit && (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) run(() => addLessonAction({ brandId, text: text.trim() }), () => setText(""));
              }}
            >
              <input aria-label="Something to remember" value={text} onChange={(e) => setText(e.target.value)} maxLength={160} placeholder="Add your own, e.g. no emojis, or always end with our opening hours" className="input min-w-[200px] flex-1 text-xs" />
              <Button type="submit" variant="ghost" disabled={isPending || text.trim().length < 4} className="min-h-[36px] !px-3.5 !py-1.5 text-xs">
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Remember
              </Button>
            </form>
          )}
        </div>
      </details>
    </Card>
  );
}
