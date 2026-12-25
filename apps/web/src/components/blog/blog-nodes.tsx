"use client";

import { useEffect, useRef, useState } from "react";
import { Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ImageOff, Plus, Trash2 } from "lucide-react";
import { usePictureUrl } from "./BlogPictures";

const removeButton = "absolute right-2 top-2 rounded-lg bg-black/60 p-1.5 text-white hover:text-destructive";

interface FieldProps {
  label: string;
  value: string;
  placeholder: string;
  maxLength: number;
  className?: string;
  rows?: number;
  onChange: (value: string) => void;
}

/**
 * A text field inside a block. The editor hands changes back a moment later, which would throw the cursor to the end,
 * so the field keeps its own text while someone is typing in it.
 */
function Field({ label, value, onChange, rows, className = "", ...rest }: FieldProps) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  useEffect(() => {
    if (document.activeElement !== ref.current) setText(value);
  }, [value]);
  const props = {
    ...rest,
    ref,
    "aria-label": label,
    className: `input ${className}`,
    value: text,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setText(e.target.value);
      onChange(e.target.value);
    },
  };
  return rows ? <textarea {...props} rows={rows} /> : <input {...props} />;
}

function PictureView({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const url = usePictureUrl(node.attrs.assetId as string | null);
  return (
    <NodeViewWrapper className="panel relative my-4 space-y-2 !p-3" contentEditable={false}>
      {url ? (
        <img src={url} alt={node.attrs.alt as string} className="max-h-[420px] w-full rounded-lg object-contain" />
      ) : (
        <span className="flex h-32 items-center justify-center gap-2 text-xs text-muted-foreground">
          <ImageOff className="h-5 w-5" /> This picture could not be shown.
        </span>
      )}
      <Field label="What the picture shows" className="!text-xs" maxLength={300} value={node.attrs.alt as string} onChange={(alt) => updateAttributes({ alt })} placeholder="Describe the picture, for screen readers and Google" />
      <Field label="Caption" className="!text-xs" maxLength={300} value={node.attrs.caption as string} onChange={(caption) => updateAttributes({ caption })} placeholder="Caption under the picture (optional)" />
      <button type="button" onClick={deleteNode} aria-label="Remove picture" className={removeButton}>
        <Trash2 className="h-4 w-4" />
      </button>
    </NodeViewWrapper>
  );
}

type Card = { title: string; text: string };

function CardsView({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const items = node.attrs.items as Card[];
  const set = (i: number, patch: Partial<Card>) => updateAttributes({ items: items.map((c, n) => (n === i ? { ...c, ...patch } : c)) });
  return (
    <NodeViewWrapper className="panel relative my-4 space-y-3 !p-3" contentEditable={false}>
      <div className="flex items-center gap-2 pr-10 text-xs text-muted-foreground">
        Number the cards as
        <Field label="Number the cards as" className="!w-32 !py-1.5 !text-xs" maxLength={20} value={node.attrs.label as string} onChange={(label) => updateAttributes({ label })} placeholder="Step (optional)" />
      </div>
      {items.map((card, i) => (
        <div key={i} className="flex items-start gap-2 border-l-4 border-primary pl-3">
          <div className="flex-1 space-y-2">
            <Field label={`Card ${i + 1} title`} className="!text-sm font-semibold" maxLength={200} value={card.title} onChange={(title) => set(i, { title })} placeholder="Card title" />
            <Field label={`Card ${i + 1} text`} className="!text-xs" rows={2} maxLength={2000} value={card.text} onChange={(text) => set(i, { text })} placeholder="Card text" />
          </div>
          {items.length > 1 && (
            <button type="button" aria-label={`Remove card ${i + 1}`} onClick={() => updateAttributes({ items: items.filter((_, n) => n !== i) })} className="p-2 text-muted-foreground hover:text-destructive">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      ))}
      {items.length < 20 && (
        <button type="button" onClick={() => updateAttributes({ items: [...items, { title: "", text: "" }] })} className="btn-ghost !px-3 !py-1.5 text-xs">
          <Plus className="h-3.5 w-3.5" /> Add a card
        </button>
      )}
      <button type="button" onClick={deleteNode} aria-label="Remove all cards" className={removeButton}>
        <Trash2 className="h-4 w-4" />
      </button>
    </NodeViewWrapper>
  );
}

const json = (v: string | null, fallback: unknown) => {
  try {
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};

/** Kept as data-* so cut and paste inside the editor keeps the block. */
const attr = (name: string, fallback: unknown) => ({
  default: fallback,
  parseHTML: (el: HTMLElement) => json(el.getAttribute(`data-${name}`), fallback),
  renderHTML: (attrs: Record<string, unknown>) => ({ [`data-${name}`]: JSON.stringify(attrs[name] ?? fallback) }),
});

export const BlogImage = Node.create({
  name: "blogImage",
  group: "block",
  atom: true,
  addAttributes: () => ({ assetId: { ...attr("asset", null), renderHTML: (a) => ({ "data-asset": JSON.stringify(a.assetId) }) }, alt: attr("alt", ""), caption: attr("caption", "") }),
  parseHTML: () => [{ tag: "div[data-blog-image]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-blog-image": "" }],
  addNodeView: () => ReactNodeViewRenderer(PictureView),
});

export const BlogCards = Node.create({
  name: "blogCards",
  group: "block",
  atom: true,
  addAttributes: () => ({ label: attr("label", ""), items: attr("items", [{ title: "", text: "" }]) }),
  parseHTML: () => [{ tag: "div[data-blog-cards]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-blog-cards": "" }],
  addNodeView: () => ReactNodeViewRenderer(CardsView),
});
