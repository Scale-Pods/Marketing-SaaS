"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Copy, FileText, Image as ImageIcon } from "lucide-react";
import { ASK_LEVEL_LABELS, ASK_MODELS, type AskLevel } from "@growth-os/shared";
import { Markdown } from "@/components/ui/Markdown";
import { Spinner } from "@/components/ui/Spinner";
import { ActionCard } from "./ActionCard";
import type { ChatMessage } from "./types";

const modelName = (id: string | null) => ASK_MODELS.find((m) => m.id === id)?.label ?? id ?? "";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => setCopied(false),
        )
      }
      className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground"
    >
      {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

interface Props {
  messages: ChatMessage[];
  /** What is being looked up for the answer now being written. */
  looking: string | null;
  onAskAgain(question: string): void;
  /** Puts words in the question box. */
  onSay(words: string): void;
}

export function Messages({ messages, looking, onAskAgain, onSay }: Props) {
  return (
    <ol className="mx-auto w-full max-w-3xl space-y-5">
      {messages.map((m, i) =>
        m.role === "user" ? (
          <li key={m.id} className="flex flex-col items-end gap-1">
            {m.files.length > 0 && (
              <ul className="flex flex-wrap justify-end gap-1">
                {m.files.map((f, n) => (
                  <li key={n} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground">
                    {f.contentType === "application/pdf" ? <FileText className="h-3 w-3" aria-hidden /> : <ImageIcon className="h-3 w-3" aria-hidden />}
                    <span className="max-w-[200px] truncate">{f.name}</span>
                  </li>
                ))}
              </ul>
            )}
            {m.body && <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-fill-secondary px-4 py-2 text-sm text-foreground">{m.body}</p>}
          </li>
        ) : (
          <li key={m.id} className="space-y-2" aria-busy={m.status === "pending"}>
            {m.body && <Markdown text={m.body} />}
            {m.status !== "failed" && m.status !== "pending" && m.cards.map((c) => <ActionCard key={`${c.id}:${c.status}`} card={c} onSay={onSay} />)}
            {m.status === "pending" && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <Spinner />
                {looking ? `Looking at ${looking}…` : m.body ? "Writing…" : "Thinking…"}
              </p>
            )}
            {m.status === "failed" && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-foreground">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden />
                <div>
                  <p>{m.problem ?? "This answer failed. Nothing was charged."}</p>
                  {messages[i - 1]?.body && (
                    <button type="button" className="mt-1 font-semibold text-primary underline underline-offset-2" onClick={() => onAskAgain(messages[i - 1]!.body)}>
                      Put the question back
                    </button>
                  )}
                </div>
              </div>
            )}
            {m.status !== "pending" && m.status !== "failed" && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                <span>
                  {modelName(m.model)}
                  {m.level ? ` · ${ASK_LEVEL_LABELS[m.level as AskLevel]}` : ""}
                  {/* fractions are carried to a later answer, so 0 here never means free */}
                  {m.credits === 0 ? " · under 1 credit" : ` · ${m.credits} ${m.credits === 1 ? "credit" : "credits"}`}
                  {m.status === "stopped" ? " · Stopped" : ""}
                </span>
                <CopyButton text={m.body} />
              </p>
            )}
            {m.lookups.length > 0 && (
              <ul aria-label="Looked at" className="flex flex-wrap gap-1 xl:hidden">
                {m.lookups.map((s) => (
                  <li key={s.href + s.label}>
                    <Link href={s.href} className="inline-block rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground">
                      {s.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ),
      )}
    </ol>
  );
}
