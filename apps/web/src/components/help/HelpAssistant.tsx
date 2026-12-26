"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import ReactMarkdown from "react-markdown";
import { ArrowLeft, HelpCircle, MessageSquarePlus, Send, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { SUPPORT_LIMITS, starterQuestions, type HelpScreen } from "@growth-os/shared";
import { rateAnswer, saveContactRequest } from "@/app/help/actions";
import { CONTACT_EMAIL } from "@/components/public/contact";
import { teamEmail } from "./mailto";

interface Message {
  id: string;
  role: "user" | "assistant";
  body: string;
  screens: HelpScreen[];
  helpful: boolean | null;
  failed?: boolean;
}

type Event =
  | { type: "start"; conversationId: string; answerId: string }
  | { type: "text"; text: string }
  | { type: "done"; screens: HelpScreen[] }
  | { type: "error"; message: string };

interface Saved {
  open: boolean;
  conversationId: string | null;
}

/** The round button in the corner of every screen, and the chat panel it opens. */
export function HelpAssistant({ userKey, workspaceName }: { userKey: string; workspaceName: string }) {
  const pathname = usePathname();
  const storageKey = `help:${userKey}`;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "contact">("chat");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [contactText, setContactText] = useState("");
  const [contactNote, setContactNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [restored, setRestored] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // The screen can change under an open chat: remember it for this browser tab only.
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as Saved | null;
      if (saved) {
        setOpen(saved.open);
        setConversationId(saved.conversationId);
      }
    } catch {
      sessionStorage.removeItem(storageKey);
    }
    setRestored(true);
  }, [storageKey]);

  useEffect(() => {
    if (restored) sessionStorage.setItem(storageKey, JSON.stringify({ open, conversationId } satisfies Saved));
  }, [restored, storageKey, open, conversationId]);

  const needsHistory = open && !!conversationId && messages.length === 0 && !busy;
  useEffect(() => {
    if (!needsHistory) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/help/chat?conversationId=${conversationId}`).catch(() => null);
      const json = res?.ok ? ((await res.json()) as { data: { messages: Message[] } }) : null;
      if (cancelled) return;
      if (json?.data.messages.length) setMessages(json.data.messages);
      else setConversationId(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [needsHistory, conversationId]);

  useEffect(() => {
    if (open && view === "chat") input.current?.focus();
  }, [open, view]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, view]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || busy) return;
      setBusy(true);
      setDraft("");
      const local = `local-${Date.now()}`;
      let answerId = `${local}-answer`;
      setMessages((m) => [
        ...m,
        { id: local, role: "user", body: q, screens: [], helpful: null },
        { id: answerId, role: "assistant", body: "", screens: [], helpful: null },
      ]);
      const update = (change: (m: Message) => Message) => {
        // the id is read now: React runs the change later, by which time the server's id has replaced the local one
        const target = answerId;
        setMessages((all) => all.map((m) => (m.id === target ? change(m) : m)));
      };
      const fail = (message: string) => update((m) => ({ ...m, body: message, failed: true }));
      try {
        const res = await fetch("/api/help/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, conversationId, path: pathname }),
        });
        if (!res.ok || !res.body) {
          const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          fail(json?.error?.message ?? "Could not send your question. Please try again.");
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finished = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop()!;
          for (const line of lines) {
            if (!line) continue;
            const event = JSON.parse(line) as Event;
            if (event.type === "start") {
              setConversationId(event.conversationId);
              update((m) => ({ ...m, id: event.answerId }));
              answerId = event.answerId;
            } else if (event.type === "text") update((m) => ({ ...m, body: m.body + event.text }));
            else if (event.type === "done") {
              finished = true;
              update((m) => ({ ...m, screens: event.screens }));
            } else {
              finished = true;
              fail(event.message);
            }
          }
        }
        if (!finished) fail("The connection dropped before the answer finished. Please ask again.");
      } catch {
        fail("Could not reach the assistant. Check your connection and try again.");
      } finally {
        setBusy(false);
      }
    },
    [busy, conversationId, pathname],
  );

  function newChat() {
    setMessages([]);
    setConversationId(null);
    setView("chat");
  }

  function talkToTeam() {
    setContactText((t) => t || [...messages].reverse().find((m) => m.role === "user")?.body || "");
    setContactNote(null);
    setView("contact");
  }

  async function sendToTeam(e: React.FormEvent) {
    e.preventDefault();
    const message = contactText.trim();
    if (!message) return;
    setSending(true);
    const res = await saveContactRequest({ message, conversationId });
    setSending(false);
    // an email shows Markdown as stray symbols
    const answer = [...messages].reverse().find((m) => m.role === "assistant" && !m.failed)?.body.replace(/[*_`#]/g, "");
    window.location.href = teamEmail(
      `Help with Growth OS: ${workspaceName}`,
      `${message}\n\nWorkspace: ${workspaceName}\nScreen: ${pathname}${answer ? `\n\nThe assistant had answered:\n${answer}` : ""}`,
    );
    setContactNote(
      res.ok
        ? { ok: true, text: `Your email app opens with the message filled in. Press Send there. We have also saved it. No email app? Write to ${CONTACT_EMAIL}.` }
        : { ok: false, text: `${res.error.message} You can still write to ${CONTACT_EMAIL}.` },
    );
    if (res.ok) setContactText("");
  }

  async function rate(id: string, helpful: boolean) {
    setMessages((all) => all.map((m) => (m.id === id ? { ...m, helpful } : m)));
    const res = await rateAnswer({ answerId: id, helpful });
    if (!res.ok) setMessages((all) => all.map((m) => (m.id === id ? { ...m, helpful: null } : m)));
  }

  const last = messages.at(-1);

  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} aria-label="Help" title="Help" className="btn-primary fixed bottom-4 right-4 z-40 !h-14 !w-14 !rounded-full !p-0 shadow-lg">
          <HelpCircle className="h-6 w-6" aria-hidden />
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="ScalePods Assistant"
          className="fixed inset-0 z-40 flex flex-col overflow-hidden border border-border bg-[var(--bg-card)] shadow-2xl sm:inset-auto sm:bottom-4 sm:right-4 sm:h-[min(620px,calc(100dvh-2rem))] sm:w-[390px] sm:rounded-2xl"
        >
          <header className="flex shrink-0 items-center gap-2 border-b border-border/50 px-4 py-3">
            {view === "contact" && (
              <button type="button" onClick={() => setView("chat")} aria-label="Back to the chat" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h2 className="flex-1 text-sm font-semibold text-foreground">{view === "chat" ? "ScalePods Assistant" : "Talk to our team"}</h2>
            {view === "chat" && messages.length > 0 && (
              <button type="button" onClick={newChat} disabled={busy} aria-label="New chat" title="New chat" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40">
                <MessageSquarePlus className="h-4 w-4" />
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close help" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </header>

          {view === "chat" ? (
            <>
              <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm" aria-live="polite">
                <p className="panel !p-3 text-foreground">Hi! Ask me about Growth OS, or tell me what is not working.</p>
                {messages.length === 0 && (
                  <div className="flex flex-wrap gap-2">
                    {starterQuestions(pathname).map((q) => (
                      <button key={q} type="button" onClick={() => ask(q)} disabled={busy} className="btn-ghost !min-h-[36px] text-xs">
                        {q}
                      </button>
                    ))}
                  </div>
                )}
                {messages.map((m) =>
                  m.role === "user" ? (
                    <p key={m.id} className="ml-8 whitespace-pre-wrap rounded-2xl bg-primary/15 px-3 py-2 text-foreground">
                      {m.body}
                    </p>
                  ) : (
                    <div key={m.id} className="mr-4 space-y-2">
                      <div className={`panel !p-3 leading-relaxed [&_ol]:mt-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5 ${m.failed ? "text-destructive" : "text-foreground"}`}>
                        {/* model-written: no links and no images, so nothing in an answer can lead somewhere else */}
                        {m.body ? (
                          <ReactMarkdown disallowedElements={["a", "img"]} unwrapDisallowed>
                            {m.body}
                          </ReactMarkdown>
                        ) : (
                          <span className="text-muted-foreground">Writing…</span>
                        )}
                      </div>
                      {m.screens.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {m.screens.map((s) => (
                            <Link
                              key={s.id}
                              href={s.href}
                              onClick={() => window.innerWidth < 640 && setOpen(false)}
                              className="btn-primary inline-flex !min-h-[36px] items-center !px-3 text-xs"
                            >
                              Open {s.label}
                            </Link>
                          ))}
                        </div>
                      )}
                      {m === last && !busy && !m.failed && m.body && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {m.helpful === null ? (
                            <>
                              <span>Was this helpful?</span>
                              <button type="button" onClick={() => rate(m.id, true)} aria-label="Yes, it helped" className="rounded-lg p-1.5 hover:text-foreground">
                                <ThumbsUp className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" onClick={() => rate(m.id, false)} aria-label="No, it did not help" className="rounded-lg p-1.5 hover:text-foreground">
                                <ThumbsDown className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <span>{m.helpful ? "Thank you." : "Sorry about that. Talk to our team below."}</span>
                          )}
                        </div>
                      )}
                    </div>
                  ),
                )}
                <div ref={end} />
              </div>

              <footer className="shrink-0 space-y-2 border-t border-border/50 px-4 py-3">
                <button type="button" onClick={talkToTeam} className="btn-ghost w-full !min-h-[36px] text-xs">
                  Talk to our team
                </button>
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void ask(draft);
                  }}
                >
                  <textarea
                    ref={input}
                    rows={2}
                    value={draft}
                    maxLength={SUPPORT_LIMITS.maxQuestionChars}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void ask(draft);
                      }
                    }}
                    placeholder="Type your question"
                    aria-label="Your question"
                    className="input min-h-[44px] flex-1 resize-none text-sm"
                  />
                  <button type="submit" disabled={busy || !draft.trim()} aria-label="Send" className="btn-primary !h-11 !w-11 !p-0">
                    <Send className="h-4 w-4" />
                  </button>
                </form>
                <p className="text-[11px] text-muted-foreground">AI answers can be wrong. Do not type passwords.</p>
              </footer>
            </>
          ) : (
            <form onSubmit={sendToTeam} className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
              <label htmlFor="help-contact" className="block text-muted-foreground">
                What do you need help with? We reply within 1 working day.
              </label>
              <textarea
                id="help-contact"
                rows={8}
                required
                autoFocus
                maxLength={SUPPORT_LIMITS.maxMessageChars}
                value={contactText}
                onChange={(e) => setContactText(e.target.value)}
                className="input w-full text-sm"
              />
              <button type="submit" disabled={sending || !contactText.trim()} className="btn-primary w-full">
                {sending ? "Sending…" : "Send to our team"}
              </button>
              {contactNote && (
                <p role="status" className={contactNote.ok ? "text-foreground" : "text-destructive"}>
                  {contactNote.text}
                </p>
              )}
            </form>
          )}
        </div>
      )}
    </>
  );
}
