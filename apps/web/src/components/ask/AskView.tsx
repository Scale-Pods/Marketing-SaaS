"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PanelLeft, SlidersHorizontal, X } from "lucide-react";
import { clsx } from "clsx";
import {
  ASK_LIMITS, ASK_STARTERS, ASK_TIER_LABELS, defaultAskModel, levelFor,
  type AskLevel, type AskModel, type AskSource,
} from "@growth-os/shared";
import { deleteChatAction, setAskModelsAction, stopAnswerAction, updateChatAction } from "@/app/(app)/ask/actions";
import { uploadChatFile } from "@/lib/client/upload";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { ChatList } from "./ChatList";
import { Composer, type Attached } from "./Composer";
import { Messages } from "./Messages";
import type { ChatMessage, ChatSummary, ModelChoice } from "./types";

interface Props {
  initialChats: ChatSummary[];
  initialChat: string | null;
  models: ModelChoice[];
  /** Every model the workspace could allow, for the admins. */
  possible: AskModel[];
  allowed: string[] | null;
  canChoose: boolean;
  projects: { id: string; name: string }[];
  brandName: string | null;
  storageKey: string;
}

type Event =
  | { type: "start"; chatId: string; answerId: string }
  | { type: "text"; text: string }
  | { type: "lookup"; says: string }
  | { type: "done"; status: ChatMessage["status"]; body: string; problem: string | null; lookups: AskSource[]; credits: number; cards: number }
  | { type: "error"; message: string };

const blank = (role: ChatMessage["role"], over: Partial<ChatMessage>): ChatMessage => ({
  id: `${role}-${Math.random().toString(36).slice(2)}`, role, status: "done", body: "", model: null, level: null, lookups: [], problem: null, credits: 0, files: [], cards: [], ...over,
});

export function AskView({ initialChats, initialChat, models, possible, allowed, canChoose, projects, brandName, storageKey }: Props) {
  const router = useRouter();
  const { notify } = useToast();
  const [chats, setChats] = useState(initialChats);
  const [chatId, setChatId] = useState<string | null>(initialChat);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(Boolean(initialChat));
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<Attached[]>([]);
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const [answerId, setAnswerId] = useState<string | null>(null);
  const [looking, setLooking] = useState<string | null>(null);
  const [modelId, setModelId] = useState(() => initialChats.find((c) => c.id === initialChat)?.model ?? defaultAskModel(models)?.id ?? "");
  const [level, setLevel] = useState<AskLevel>(() => initialChats.find((c) => c.id === initialChat)?.level ?? "medium");
  const [projectId, setProjectId] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [deleting, setDeleting] = useState<ChatSummary | null>(null);
  const [choosing, setChoosing] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  // the chat on screen, for replies that arrive after the person has moved to another
  const showing = useRef<string | null>(initialChat);
  // goes up each time the person opens a chat or starts one: an answer writes only to the screen it was asked on
  const visit = useRef(0);

  const model = models.find((m) => m.id === modelId) ?? (defaultAskModel(models) as ModelChoice | undefined);
  const chat = chats.find((c) => c.id === chatId) ?? null;
  const pending = messages.some((m) => m.status === "pending");
  const lookedAt = [...messages].reverse().find((m) => m.lookups.length)?.lookups ?? [];
  const chatChars = messages.reduce((n, m) => n + m.body.length, 0);

  // a new chat starts with the person's last choice
  useEffect(() => {
    if (initialChat) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as { model?: string; level?: AskLevel } | null;
      if (saved?.model && models.some((m) => m.id === saved.model)) setModelId(saved.model);
      if (saved?.level) setLevel(saved.level);
    } catch {
      localStorage.removeItem(storageKey);
    }
  }, [initialChat, models, storageKey]);

  const load = useCallback(async (id: string): Promise<ChatMessage[] | null> => {
    const res = await fetch(`/api/ask?chatId=${id}`).catch(() => null);
    const json = res?.ok ? ((await res.json()) as { data: { messages: ChatMessage[] } }) : null;
    return json?.data.messages ?? null;
  }, []);

  const remember = (id: string | null) => {
    showing.current = id;
    window.history.replaceState(null, "", id ? `/ask?chat=${id}` : "/ask");
  };

  const open = useCallback(
    async (id: string) => {
      visit.current += 1;
      showing.current = id;
      setChatId(id);
      setMessages([]);
      setListOpen(false);
      setLoading(true);
      setSending(false);
      setLooking(null);
      window.history.replaceState(null, "", `/ask?chat=${id}`);
      const found = await load(id);
      if (showing.current !== id) return;
      setLoading(false);
      if (found) setMessages(found);
      else notify("That chat could not be loaded.", "error");
      const c = chats.find((x) => x.id === id);
      if (c) {
        setModelId(c.model);
        setLevel(c.level);
      }
    },
    [chats, load, notify],
  );

  useEffect(() => {
    if (initialChat) void open(initialChat);
    // only when the page is first shown
  }, []);

  // An answer still being written elsewhere (the page was left while it ran): look again until it is finished.
  const waiting = Boolean(chatId) && pending && !sending;
  useEffect(() => {
    if (!waiting || !chatId) return;
    const timer = setInterval(async () => {
      const found = await load(chatId);
      if (found && showing.current === chatId) setMessages(found);
    }, 3000);
    return () => clearInterval(timer);
  }, [waiting, chatId, load]);

  const last = messages.at(-1);
  // keep the newest words in view (the braces matter: newer browsers return a value here, which React would take for a clean-up)
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, last?.body, last?.cards.length, looking]);

  const startNew = () => {
    visit.current += 1;
    remember(null);
    setChatId(null);
    setMessages([]);
    setLoading(false);
    setSending(false);
    setLooking(null);
    setListOpen(false);
  };

  async function attach(chosen: File[]) {
    const room = ASK_LIMITS.maxFiles - files.length;
    if (chosen.length > room) notify(`Attach ${ASK_LIMITS.maxFiles} files at most.`, "error");
    for (const file of chosen.slice(0, Math.max(0, room))) {
      setUploading((n) => n + 1);
      try {
        const done = await uploadChatFile(file);
        setFiles((all) => [...all, done]);
      } catch (e) {
        notify(e instanceof Error ? e.message : "The file could not be attached.", "error");
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function send(question = draft) {
    if (!model || sending || pending) return;
    const sent = files;
    const startedIn = chatId;
    const usedLevel = levelFor(model, level);
    const mine = blank("user", { body: question.trim(), files: sent.map((f) => ({ name: f.name, contentType: f.contentType })) });
    const answer = blank("assistant", { status: "pending", model: model.id, level: usedLevel });
    setMessages((all) => [...all, mine, answer]);
    setDraft("");
    setFiles([]);
    setSending(true);
    setAnswerId(null);
    localStorage.setItem(storageKey, JSON.stringify({ model: model.id, level: usedLevel }));

    let here = startedIn;
    const asked = visit.current;
    const onScreen = () => visit.current === asked;
    const change = (patch: (m: ChatMessage) => Partial<ChatMessage>) => {
      if (onScreen()) setMessages((all) => all.map((m) => (m.id === answer.id ? { ...m, ...patch(m) } : m)));
    };
    const giveBack = (message: string) => {
      notify(message, "error");
      if (!onScreen()) return;
      setMessages((all) => all.filter((m) => m.id !== mine.id && m.id !== answer.id));
      setDraft(question);
      setFiles(sent);
    };

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: startedIn,
          model: model.id,
          level: usedLevel,
          message: question.trim(),
          files: sent.map((f) => ({ key: f.key, name: f.name })),
          projectId: startedIn ? null : projectId || null,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      if (!res.ok || !res.body) {
        const json = (await res.json().catch(() => null)) as { error?: { message: string } } | null;
        giveBack(json?.error?.message ?? "Your question could not be sent.");
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      for (;;) {
        const { done, value } = await reader.read();
        buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = done ? "" : lines.pop()!;
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line) as Event;
          if (event.type === "start") {
            if (!startedIn) {
              const summary: ChatSummary = {
                id: event.chatId, title: question.trim().replace(/\s+/g, " ").slice(0, 80) || "Files", pinned: false,
                projectId: projectId || null, model: model.id, level: usedLevel, lastMessageAt: new Date().toISOString(),
              };
              setChats((all) => [summary, ...all]);
              if (onScreen()) {
                remember(event.chatId);
                setChatId(event.chatId);
              }
              here = event.chatId;
            } else {
              setChats((all) => {
                const found = all.find((c) => c.id === startedIn);
                return found ? [{ ...found, model: model.id, level: usedLevel }, ...all.filter((c) => c.id !== startedIn)] : all;
              });
            }
            if (onScreen()) setAnswerId(event.answerId);
          } else if (event.type === "text") {
            if (onScreen()) setLooking(null);
            change((m) => ({ body: m.body + event.text }));
          } else if (event.type === "lookup") {
            if (onScreen()) setLooking(event.says);
          } else if (event.type === "done") {
            finished = true;
            change(() => ({ status: event.status, body: event.body, problem: event.problem, lookups: event.lookups, credits: event.credits }));
            // the cards have their ids only once saved, so the chat is read again
            if (event.cards > 0 && here) {
              const saved = await load(here);
              if (saved && onScreen()) setMessages(saved);
            }
          } else {
            finished = true;
            giveBack(event.message);
          }
        }
        if (done) break;
      }
      // the connection dropped: the answer may still be being written, so look at what was saved
      if (!finished) throw new Error("cut off");
    } catch {
      const found = here ? await load(here) : null;
      if (found) {
        if (onScreen()) setMessages(found);
      } else giveBack("The connection dropped. Check your internet and try again.");
    } finally {
      if (onScreen()) {
        setSending(false);
        setLooking(null);
        setAnswerId(null);
      }
      // the credit balance at the top of the screen
      router.refresh();
    }
  }

  async function stop() {
    const id = answerId ?? messages.find((m) => m.status === "pending")?.id;
    if (!id) return;
    const result = await stopAnswerAction({ answerId: id });
    if (!result.ok) notify(result.error.message, "error");
  }

  async function change(c: ChatSummary, patch: Partial<Pick<ChatSummary, "title" | "pinned" | "projectId">>) {
    const before = chats;
    setChats((all) => all.map((x) => (x.id === c.id ? { ...x, ...patch } : x)));
    const result = await updateChatAction({ chatId: c.id, ...patch });
    if (!result.ok) {
      setChats(before);
      notify(result.error.message, "error");
    }
  }

  async function remove(c: ChatSummary) {
    setDeleting(null);
    const result = await deleteChatAction({ chatId: c.id });
    if (!result.ok) return notify(result.error.message, "error");
    setChats((all) => all.filter((x) => x.id !== c.id));
    if (c.id === chatId) startNew();
  }

  const list = (
    <ChatList
      chats={chats}
      projects={projects}
      current={chatId}
      onOpen={(id) => void open(id)}
      onNew={startNew}
      onPin={(c) => void change(c, { pinned: !c.pinned })}
      onRename={(c, title) => void change(c, { title })}
      onMove={(c, id) => void change(c, { projectId: id })}
      onDelete={setDeleting}
    />
  );
  const chatProject = projects.find((p) => p.id === (chat ? chat.projectId : projectId));

  return (
    <div className="ask-screen flex min-h-0 gap-4">
      <aside className="panel hidden w-56 shrink-0 !p-3 lg:block">{list}</aside>

      {listOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Your chats">
          <div className="h-full w-72 max-w-[85vw] border-r border-border bg-[var(--bg-card)] p-3">{list}</div>
          <button type="button" aria-label="Close the list of chats" className="flex-1 bg-black/50" onClick={() => setListOpen(false)} />
        </div>
      )}

      <section aria-label="Conversation" className="panel flex min-w-0 flex-1 flex-col gap-3 !p-3">
        <header className="flex items-center gap-2">
          <button type="button" onClick={() => setListOpen(true)} className="btn-ghost !px-2 !py-1.5 lg:hidden" aria-label="Your chats">
            <PanelLeft className="h-4 w-4" aria-hidden />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{chat?.title ?? "Ask AI"}</h1>
          {canChoose && (
            <button type="button" onClick={() => setChoosing(true)} className="btn-ghost !py-1.5 text-xs">
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Models
            </button>
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-1">
          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground" role="status">Loading…</p>
          ) : messages.length ? (
            <Messages messages={messages} looking={looking} onAskAgain={setDraft} onSay={setDraft} />
          ) : (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-4 text-center">
              <p className="text-lg font-semibold text-foreground">What do you want to do?</p>
              <p className="text-sm text-muted-foreground">
                It can take you from your business details to a plan, its posts and the schedule, answer questions about your work, and write drafts. Each step is a card with its price, and nothing happens until you press it. This chat is private to you.
              </p>
              <ul className="grid w-full gap-2 sm:grid-cols-2">
                {ASK_STARTERS.map((q) => (
                  <li key={q}>
                    <button type="button" onClick={() => setDraft(q)} className="h-full w-full rounded-xl border border-border p-3 text-left text-xs text-foreground hover:bg-fill-tertiary">
                      {q}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div ref={end} />
        </div>

        {model ? (
          <Composer
            models={models}
            model={model}
            level={levelFor(model, level)}
            draft={draft}
            files={files}
            uploading={uploading > 0}
            busy={sending || pending}
            canStop={Boolean(answerId) || (!sending && pending)}
            chatChars={chatChars}
            onDraft={setDraft}
            onModel={setModelId}
            onLevel={setLevel}
            onAttach={(chosen) => void attach(chosen)}
            onRemove={(key) => setFiles((all) => all.filter((f) => f.key !== key))}
            onSend={() => void send()}
            onStop={() => void stop()}
          />
        ) : (
          <p role="note" className="rounded-xl border border-border p-3 text-center text-sm text-muted-foreground">
            {canChoose ? "Every model is switched off. Turn one on under “Models” to ask a question." : "No model is switched on for this workspace. Ask an owner or admin."}
          </p>
        )}
      </section>

      <aside aria-label="What it is using" className="panel hidden w-48 shrink-0 space-y-4 overflow-y-auto !p-3 text-xs xl:block">
        <div>
          <h2 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Brand</h2>
          <p className="mt-1 text-foreground">{brandName ?? "None yet"}</p>
        </div>
        {projects.length > 0 && (
          <div>
            <h2 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Project</h2>
            {chat ? (
              <p className="mt-1 text-foreground">{chatProject?.name ?? "None"}</p>
            ) : (
              <select aria-label="Project for the new chat" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={clsx("input mt-1 !py-1 !text-xs")}>
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        <div>
          <h2 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Looked at</h2>
          {lookedAt.length ? (
            <ul className="mt-1 space-y-1">
              {lookedAt.map((s) => (
                <li key={s.href + s.label}>
                  <Link href={s.href} className="text-primary underline underline-offset-2">
                    {s.label}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-muted-foreground">Nothing yet.</p>
          )}
        </div>
      </aside>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this chat?"
        message={`“${deleting?.title ?? ""}” and its files are removed for good. Credits already used are not returned.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
      {canChoose && (
        <ModelsDialog
          open={choosing}
          possible={possible}
          allowed={allowed}
          onClose={() => setChoosing(false)}
          onSaved={() => {
            setChoosing(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function ModelsDialog({ open, possible, allowed, onClose, onSaved }: { open: boolean; possible: AskModel[]; allowed: string[] | null; onClose(): void; onSaved(): void }) {
  const { notify } = useToast();
  const [picked, setPicked] = useState<string[]>(allowed ?? possible.map((m) => m.id));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setPicked(allowed ?? possible.map((m) => m.id));
  }, [open, allowed, possible]);

  async function save() {
    setSaving(true);
    // everything ticked means "whatever there is", so a model added later is allowed too
    const all = possible.every((m) => picked.includes(m.id));
    const result = await setAskModelsAction({ models: all ? null : picked.filter((id) => possible.some((m) => m.id === id)) });
    setSaving(false);
    if (!result.ok) return notify(result.error.message, "error");
    onSaved();
  }

  return (
    <Modal open={open} onClose={onClose} title="Models your workspace can use">
      <p className="text-sm text-muted-foreground">Stronger models cost more credits. Untick them all to switch Ask AI off.</p>
      <ul className="mt-3 space-y-1">
        {possible.map((m) => (
          <li key={m.id}>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={picked.includes(m.id)} onChange={(e) => setPicked((all) => (e.target.checked ? [...all, m.id] : all.filter((x) => x !== m.id)))} />
              {m.label}
              <span className="text-xs text-muted-foreground">{ASK_TIER_LABELS[m.tier]}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-ghost text-sm">
          <X className="h-3.5 w-3.5" aria-hidden /> Cancel
        </button>
        <button type="button" onClick={() => void save()} disabled={saving} className="btn-primary text-sm">
          Save
        </button>
      </div>
    </Modal>
  );
}
