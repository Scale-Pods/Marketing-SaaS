"use client";

import { useEffect, useMemo, useState } from "react";
import { Monitor, Smartphone, X } from "lucide-react";
import { renderBlogPage, type BlogBrand, type BlogContent } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";

interface FrameProps {
  content: BlogContent;
  brand: BlogBrand;
  imageUrls: Record<string, string>;
  className?: string;
}

/**
 * The finished page, drawn by the same code that makes the downloads. In a frame, so its styles and the app's stay
 * apart. Links open in a new tab. Never add allow-scripts here: with allow-same-origin it would undo the sandbox.
 */
export function BlogFrame({ content, brand, imageUrls, className }: FrameProps) {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(new Date().toISOString()), []);
  const html = useMemo(
    () => renderBlogPage({ ...content, title: content.title.trim() || "Untitled post" }, { brand, imageUrl: (id) => imageUrls[id] ?? null, date: today }, '<base target="_blank">\n'),
    [content, brand, imageUrls, today],
  );
  return <iframe title="Preview of the post" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={html} className={className} />;
}

export function BlogPreviewModal({ onClose, ...frame }: Omit<FrameProps, "className"> & { onClose: () => void }) {
  const [phone, setPhone] = useState(false);
  const device = (isPhone: boolean, label: string, Icon: typeof Monitor) => (
    <button
      type="button"
      aria-pressed={phone === isPhone}
      onClick={() => setPhone(isPhone)}
      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${phone === isPhone ? "bg-primary text-ctaText" : "text-muted-foreground hover:text-foreground"}`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
  return (
    <Modal open onClose={onClose} title="Preview" size="2xl" bare>
      <div className="flex h-[90vh] flex-col">
        <div className="flex items-center gap-2 border-b border-border/50 px-4 py-2.5">
          <span className="text-sm font-semibold text-foreground">Preview</span>
          <span className="ml-auto flex items-center gap-1">
            {device(false, "Computer", Monitor)}
            {device(true, "Phone", Smartphone)}
          </span>
          <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 justify-center bg-black/40">
          <BlogFrame {...frame} className={`h-full border-0 bg-white ${phone ? "w-[390px] max-w-full" : "w-full"}`} />
        </div>
      </div>
    </Modal>
  );
}
