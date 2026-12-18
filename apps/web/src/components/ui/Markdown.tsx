import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Model-written Markdown, shown as formatted text. It is untrusted (it can quote scraped pages), so: raw HTML is never
 * rendered (react-markdown's default), images are dropped (they would load an address somebody else chose), and links
 * open in a new tab without passing anything back.
 */
const COMPONENTS: Components = {
  h1: ({ children }) => <h3 className="mt-5 text-base font-semibold text-foreground first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-5 text-base font-semibold text-foreground first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-4 text-sm font-semibold text-foreground first:mt-0">{children}</h4>,
  h4: ({ children }) => <h5 className="mt-3 text-xs font-semibold uppercase tracking-wide text-primary first:mt-0">{children}</h5>,
  p: ({ children }) => <p className="mt-2 first:mt-0">{children}</p>,
  ul: ({ children }) => <ul className="mt-2 list-disc space-y-1.5 pl-5 marker:text-primary">{children}</ul>,
  ol: ({ children }) => <ol className="mt-2 list-decimal space-y-1.5 pl-5 marker:text-primary">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="mt-2 border-l-2 border-primary/50 pl-3 text-muted-foreground">{children}</blockquote>,
  table: ({ children }) => (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-border px-2 py-1.5 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b border-border/40 px-2 py-1.5 align-top">{children}</td>,
  hr: () => <hr className="my-4 border-border/50" />,
  code: ({ children }) => <code className="rounded bg-foreground/10 px-1 py-0.5 text-[0.85em]">{children}</code>,
};

/** Models sometimes wrap the whole answer in a ```markdown fence, which would show it as code. */
const unfence = (text: string) => text.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n?```$/i, "$1");

export function Markdown({ text, empty = "No notes recorded for this section." }: { text: string; empty?: string }) {
  if (!text.trim()) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="max-w-3xl break-words text-sm leading-relaxed text-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS} disallowedElements={["img"]}>
        {unfence(text)}
      </ReactMarkdown>
    </div>
  );
}
