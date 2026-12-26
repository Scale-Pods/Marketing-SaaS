"use client";

import { useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { ListItem } from "@tiptap/extension-list";
import Placeholder from "@tiptap/extension-placeholder";
import { Bold, Check, Heading2, Heading3, Image as ImageIcon, Italic, LayoutGrid, Link2, List, ListOrdered, Minus, Quote, Redo2, Undo2, X } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { UPLOAD_RULES, blocksToDoc, docToBlocks, safeLink, type BlogBlock, type EditorNode } from "@growth-os/shared";
import { useToast } from "@/components/ui/Toast";
import { BlogCards, BlogImage } from "./blog-nodes";

const extensions = [
  // Only what a stored post can hold, so nothing looks right here and is missing on the website.
  StarterKit.configure({
    heading: { levels: [2, 3] },
    code: false,
    codeBlock: false,
    strike: false,
    underline: false,
    listItem: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: "https", isAllowedUri: (url) => safeLink(url) !== null },
  }),
  // One level of list: an item holds lines of text, not another list.
  ListItem.extend({ content: "paragraph+" }),
  Placeholder.configure({ placeholder: "Start with a heading, or just write…" }),
  BlogImage,
  BlogCards,
];

interface RichTextProps {
  initial: BlogBlock[];
  onChange: (blocks: BlogBlock[]) => void;
  /** Upload a picture and return its id. */
  onUpload: (file: File) => Promise<string>;
}

/** The body of the post. Works on its own copy; `initial` is read once. */
export function RichText({ initial, onChange, onUpload }: RichTextProps) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: blocksToDoc(initial),
    onUpdate: ({ editor }) => onChange(docToBlocks(editor.getJSON())),
    editorProps: { attributes: { class: "blog-prose", role: "textbox", "aria-multiline": "true", "aria-label": "Post text" } },
  });
  if (!editor) return <div className="panel min-h-[360px]" aria-busy="true" />;
  return (
    <div className="rounded-xl border border-border">
      <Toolbar editor={editor} onUpload={onUpload} />
      <EditorContent editor={editor} />
    </div>
  );
}

/** Its own component because it can only follow an editor that already exists. */
function Toolbar({ editor, onUpload }: { editor: Editor; onUpload: RichTextProps["onUpload"] }) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const on = useEditorState({
    editor,
    selector: ({ editor }) => ({
      h2: editor.isActive("heading", { level: 2 }),
      h3: editor.isActive("heading", { level: 3 }),
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      link: editor.isActive("link"),
      bullets: editor.isActive("bulletList"),
      numbers: editor.isActive("orderedList"),
      quote: editor.isActive("blockquote"),
      undo: editor.can().undo(),
      redo: editor.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();

  /** Add a picture or cards with a line to go on writing. After a selected block, never in place of it. */
  function insertBlock(node: EditorNode) {
    const { selection } = editor.state;
    const nodes = [node, { type: "paragraph" }];
    if (selection instanceof NodeSelection) chain().insertContentAt(selection.to, nodes).run();
    else chain().insertContent(nodes).run();
  }

  async function addPicture(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const assetId = await onUpload(file);
      insertBlock({ type: "blogImage", attrs: { assetId, alt: "", caption: "" } });
    } catch (e) {
      notify(e instanceof Error ? e.message : "The picture could not be uploaded.", "error");
    } finally {
      setUploading(false);
    }
  }

  function applyLink() {
    const typed = (link ?? "").trim();
    if (!typed) {
      chain().extendMarkRange("link").unsetLink().run();
      return setLink(null);
    }
    const href = safeLink(typed);
    if (!href) return notify("That is not a web address. Try something like example.com/page.", "error");
    // With nothing selected the address itself becomes the linked text.
    if (editor.state.selection.empty && !on.link) chain().insertContent({ type: "text", text: typed, marks: [{ type: "link", attrs: { href } }] }).run();
    else chain().extendMarkRange("link").setLink({ href }).run();
    setLink(null);
  }

  const tools: ({ label: string; Icon: typeof Bold; active?: boolean; disabled?: boolean; run: () => void } | null)[] = [
    { label: "Heading", Icon: Heading2, active: on.h2, run: () => chain().toggleHeading({ level: 2 }).run() },
    { label: "Small heading", Icon: Heading3, active: on.h3, run: () => chain().toggleHeading({ level: 3 }).run() },
    null,
    { label: "Bold", Icon: Bold, active: on.bold, run: () => chain().toggleBold().run() },
    { label: "Italic", Icon: Italic, active: on.italic, run: () => chain().toggleItalic().run() },
    { label: "Link", Icon: Link2, active: on.link, run: () => setLink(link === null ? ((editor.getAttributes("link").href as string | undefined) ?? "") : null) },
    null,
    { label: "Bullet list", Icon: List, active: on.bullets, run: () => chain().toggleBulletList().run() },
    { label: "Numbered list", Icon: ListOrdered, active: on.numbers, run: () => chain().toggleOrderedList().run() },
    { label: "Quote", Icon: Quote, active: on.quote, run: () => chain().toggleBlockquote().run() },
    { label: "Dividing line", Icon: Minus, run: () => chain().setHorizontalRule().run() },
    null,
    { label: "Add a picture", Icon: ImageIcon, disabled: uploading, run: () => fileRef.current?.click() },
    { label: "Add cards, such as numbered steps", Icon: LayoutGrid, run: () => insertBlock({ type: "blogCards", attrs: { label: "", items: [{ title: "", text: "" }] } }) },
    null,
    { label: "Undo", Icon: Undo2, disabled: !on.undo, run: () => chain().undo().run() },
    { label: "Redo", Icon: Redo2, disabled: !on.redo, run: () => chain().redo().run() },
  ];

  return (
    <div role="toolbar" aria-label="Text tools" className="sticky top-[69px] z-10 flex flex-wrap items-center gap-0.5 rounded-t-xl border-b border-border bg-[var(--background)] px-2 py-1.5">
      {tools.map((t, i) =>
        t ? (
          <button
            key={t.label}
            type="button"
            title={t.label}
            aria-label={t.label}
            aria-pressed={t.active}
            disabled={t.disabled}
            onClick={t.run}
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:opacity-30 ${t.active ? "bg-primary text-ctaText" : "text-muted-foreground hover:bg-[var(--fill-tertiary)] hover:text-foreground"}`}
          >
            <t.Icon className="h-4 w-4" />
          </button>
        ) : (
          <span key={i} aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        ),
      )}
      {uploading && (
        <span role="status" className="ml-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner className="h-3.5 w-3.5" /> Uploading…
        </span>
      )}
      {link !== null && (
        <span className="flex w-full items-center gap-1 pt-1.5">
          <input
            autoFocus
            aria-label="Link address"
            className="input !py-1.5 !text-xs"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") setLink(null);
            }}
            placeholder="example.com/page (leave empty to remove the link)"
          />
          <button type="button" onClick={applyLink} aria-label="Set link" className="rounded-lg p-2 text-primary"><Check className="h-4 w-4" /></button>
          <button type="button" onClick={() => setLink(null)} aria-label="Cancel link" className="rounded-lg p-2 text-muted-foreground"><X className="h-4 w-4" /></button>
        </span>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={UPLOAD_RULES["blog-image"].types.join(",")}
        className="hidden"
        onChange={(e) => {
          void addPicture(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
