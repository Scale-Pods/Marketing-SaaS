"use client";

import { FileText, Paperclip, X } from "lucide-react";
import { CREATE_LIMITS, ideasCredits, pdfPages, type AiChoiceId } from "@growth-os/shared";
import { uploadCreateFile } from "@/lib/client/upload";

/** A picture or a PDF added to a message, as it sits in the box before it is sent. */
export interface Attached {
  path: string;
  name: string;
  /** Of a picture. */
  preview: string | null;
  contentType: string;
  size: number;
  pages: number | null;
}

export async function attachFile(f: File, brandId: string): Promise<Attached> {
  const pdf = f.type === "application/pdf";
  const bytes = pdf
    ? await f.arrayBuffer().catch(() => {
        throw new Error("That file could not be opened. Close it if it is open somewhere else, then attach it again.");
      })
    : null;
  const pages = bytes ? pdfPages(new Uint8Array(bytes)) : null;
  if (pdf && (f.size > CREATE_LIMITS.pdfBytes || (pages ?? 0) > CREATE_LIMITS.pdfPages)) {
    throw new Error(`That PDF is too long: up to ${CREATE_LIMITS.pdfPages} pages and ${CREATE_LIMITS.pdfBytes / 1024 / 1024} MB. Attach only the pages that matter.`);
  }
  const path = await uploadCreateFile(f, brandId);
  return { path, name: f.name, preview: pdf ? null : URL.createObjectURL(f), contentType: f.type, size: f.size, pages };
}

/** What three ideas cost with the AI that writes them, and the file they are made from. */
export function ideasPrice(writers: readonly { id: AiChoiceId; credits: number }[], ai: AiChoiceId, file: Attached | null): number {
  const writer = writers.find((w) => w.id === ai);
  return ai === "fast" || !writer ? ideasCredits(file) : writer.credits + ideasCredits(file) - 1;
}

export function AttachButton({ busy, onPick }: { busy: boolean; onPick: (file: File) => void }) {
  return (
    <label className="btn-ghost inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 !rounded-full !px-3.5 !py-1.5 text-xs">
      <Paperclip className="h-3.5 w-3.5" /> {busy ? "Uploading…" : "Picture or PDF"}
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp,application/pdf"
        disabled={busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          // so the same file can be chosen again after it was removed
          e.target.value = "";
          if (f) onPick(f);
        }}
        className="sr-only"
      />
    </label>
  );
}

export function AttachedChip({ file, onRemove }: { file: Attached; onRemove: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-fill-tertiary py-1 pl-1.5 pr-3 text-xs text-foreground">
      {file.preview ? <img src={file.preview} alt="" className="h-7 w-7 rounded-full object-cover" /> : <FileText className="ml-1 h-4 w-4 text-primary" />}
      <span className="max-w-[220px] truncate">{file.name}</span>
      <button type="button" onClick={onRemove} aria-label="Remove the file" className="text-muted-foreground hover:text-foreground">
        <X className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}
