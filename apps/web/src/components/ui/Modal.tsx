"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { X } from "lucide-react";

type ModalSize = "md" | "lg" | "xl" | "2xl" | "video";

const SIZES: Record<ModalSize, string> = {
  md: "max-w-md",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
  "2xl": "max-w-6xl",
  video: "max-w-4xl aspect-video",
};

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: ModalSize;
  children: React.ReactNode;
  /** No padding and no title bar: the content draws its own layout. The title still names the window for screen readers. */
  bare?: boolean;
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

/** Open windows, the top one last: only it answers the keyboard. */
const openStack: symbol[] = [];

/** Accessible modal: Esc and backdrop close it, focus is trapped inside and restored on close. */
export function Modal({ open, onClose, title, size = "md", children, bare = false }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Rendered straight onto <body>: a fixed overlay inside any ancestor with backdrop-filter (every
  // card) would be sized to that ancestor instead of the screen.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Callers pass a new onClose on every render. Kept in a ref so that opening (and only opening) moves the focus: a page
  // refresh behind an open window must not throw the reader back to its top.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>(FOCUSABLE)?.focus();

    const me = Symbol();
    openStack.push(me);

    function onKey(e: KeyboardEvent) {
      if (openStack.at(-1) !== me) return;
      if (e.key === "Escape") {
        close.current();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      openStack.splice(openStack.indexOf(me), 1);
      previouslyFocused?.focus();
    };
  }, [open, mounted]);

  if (!open || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="modal-overlay absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx(
          "modal-panel relative w-full",
          bare ? "overflow-hidden" : "p-6",
          !bare && size !== "video" && "max-h-[90vh] overflow-y-auto",
          SIZES[size]
        )}
      >
        {!bare && (
          <div className="flex items-center justify-between mb-4 shrink-0">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
            <button
              onClick={onClose}
              aria-label="Close dialog"
              className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground transition-colors"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
