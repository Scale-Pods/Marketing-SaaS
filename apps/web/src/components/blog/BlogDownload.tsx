"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { BLOG_KITS, type BlogKit } from "@growth-os/shared";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

/** Choose what the website is made with, and get the approved post as a ZIP with a short guide inside. */
export function BlogDownload({ postId, slug, onClose }: { postId: string; slug: string; onClose: () => void }) {
  const { notify } = useToast();
  const [kit, setKit] = useState<BlogKit>("html");
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(`/api/blog/download?${new URLSearchParams({ id: postId, kit })}`);
      if (!res.ok) {
        const reply = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(reply?.error?.message ?? "The download did not work. Please try again.");
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug}-${kit}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      notify("Downloaded. The file README.txt inside says what to do next.", "success");
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : "The download did not work. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Download for your website" size="lg">
      <p className="mb-3 text-sm text-muted-foreground">What is the website made with? If you are not sure, choose “Any website” or ask whoever looks after it.</p>
      <div role="radiogroup" aria-label="What the website is made with" className="grid gap-2 sm:grid-cols-2">
        {BLOG_KITS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={kit === k.id}
            onClick={() => setKit(k.id)}
            className={`rounded-xl border p-3 text-left transition-colors ${kit === k.id ? "border-primary bg-[var(--fill-secondary)]" : "border-border hover:bg-[var(--fill-tertiary)]"}`}
          >
            <span className="block text-sm font-semibold text-foreground">{k.name}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{k.hint}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">You get a ZIP with the post, its pictures and a guide in plain words. Later changes to the post need a new approval and a new download.</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose} className="min-h-[40px]">Cancel</Button>
        <Button type="button" loading={busy} onClick={download} className="min-h-[40px]">
          <Download className="h-4 w-4" /> Download
        </Button>
      </div>
    </Modal>
  );
}
