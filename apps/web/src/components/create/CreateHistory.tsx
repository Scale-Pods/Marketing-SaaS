"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { CreateDraft } from "@growth-os/db";
import { deleteCreateChatAction, updateCreateChatAction } from "@/app/(app)/create/actions";
import { HistoryDrawer } from "@/components/history/HistoryDrawer";
import type { BadgeTone } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";

const STATUS: Record<CreateDraft["status"], { label: string; tone: BadgeTone }> = {
  thinking: { label: "Thinking", tone: "blue" },
  ready: { label: "Pick an idea", tone: "blue" },
  making: { label: "Being made", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Not made", tone: "orange" },
};

export interface CreateChat {
  id: string;
  thread: string;
  title: string;
  at: string;
  pinned: boolean;
  status: CreateDraft["status"];
  agent: string;
  thumb: string | null;
}

/** Earlier chats of the Create screen, in the panel at the top. */
export function CreateHistory({ chats, current }: { chats: CreateChat[]; current: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const { notify } = useToast();
  const [deleting, setDeleting] = useState<CreateChat | null>(null);
  const open = chats.find((c) => c.id === current);

  async function change(id: string, patch: { title?: string; pinned?: boolean }) {
    const res = await updateCreateChatAction({ draftId: id, ...patch });
    if (!res.ok) notify(res.error.message, "error");
    else router.refresh();
  }

  async function remove(chat: CreateChat) {
    setDeleting(null);
    const res = await deleteCreateChatAction({ draftId: chat.id });
    if (!res.ok) return notify(res.error.message, "error");
    if (chat.id === current) router.push(pathname);
    else router.refresh();
  }

  return (
    <>
      <HistoryDrawer
        what="chats"
        current={open?.id ?? null}
        rows={chats.map((c) => ({ id: c.id, title: c.title, at: c.at, pinned: c.pinned, status: STATUS[c.status], note: c.agent, thumb: c.thumb }))}
        onOpen={(id) => router.push(`/create?draft=${id}`)}
        onRename={(id, title) => void change(id, { title })}
        onPin={(id, pinned) => void change(id, { pinned })}
        onDelete={(id) => setDeleting(chats.find((c) => c.id === id) ?? null)}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this chat?"
        message={`“${deleting?.title ?? ""}” is removed from your chats. Posts you saved, and the pictures and videos in the studios, are kept. Credits already used are not returned.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
