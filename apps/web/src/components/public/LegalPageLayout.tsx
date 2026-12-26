import Link from "next/link";
import { AlertCircle, CalendarClock } from "lucide-react";
import { LandingNav } from "@/components/landing/LandingNav";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { Card } from "@/components/ui/Card";

export interface LegalSection {
  heading: string;
  body: React.ReactNode;
}

interface LegalPageLayoutProps {
  title: string;
  /** Pages still waiting for their text show only these headings, under a "draft" notice. */
  headings?: string[];
  /** A finished page: each section has its text. No draft notice. */
  sections?: LegalSection[];
  /** "17 December 2026". Shown under the title of a finished page. */
  updated?: string;
}

const LEGAL_LINKS = [
  { href: "/legal/terms", label: "Terms" },
  { href: "/legal/privacy", label: "Privacy" },
  { href: "/legal/sub-processors", label: "Sub-processors" },
  { href: "/legal/security", label: "Security" },
  { href: "/legal/data-deletion", label: "Data deletion" },
  { href: "/legal/refunds", label: "Refunds" },
  { href: "/legal/contact", label: "Contact" },
];

/** "Information we collect" becomes "information-we-collect": the anchor for a section. */
function slug(text: string) {
  return text
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function LegalPageLayout({ title, headings = [], sections, updated }: LegalPageLayoutProps) {
  const toc = sections ?? headings.map((h) => ({ heading: h, body: null }));

  return (
    <div className="min-h-screen flex flex-col text-foreground">
      <LandingNav />
      <main className="relative mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:px-6 lg:py-16">
        <div className="orb -top-10 left-0 h-60 w-72 bg-primary/15" aria-hidden="true" />
        <div className="orb right-0 top-40 h-60 w-72 bg-secondary/15" aria-hidden="true" />

        <div className="relative space-y-8">
          {!sections && (
            <div
              role="note"
              className="flex items-center gap-2.5 panel !bg-primary/10 px-4 py-3 text-xs font-semibold text-primary"
            >
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>Draft: to be reviewed by our lawyer</span>
            </div>
          )}

          <header className="space-y-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">{title}</h1>
            {sections && updated && (
              <span className="badge badge-grey !normal-case">
                <CalendarClock className="h-3.5 w-3.5" />
                Last updated {updated}
              </span>
            )}
          </header>

          <div className="grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-start">
            {/* On this page: sticky list of sections */}
            <nav aria-label="On this page" className="card hidden !rounded-2xl p-4 lg:sticky lg:top-24 lg:block">
              <div className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">On this page</div>
              <ol className="space-y-0.5">
                {toc.map((s, idx) => (
                  <li key={s.heading}>
                    <a
                      href={`#${slug(s.heading)}`}
                      className="flex gap-2 rounded-lg px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-fill-tertiary hover:text-foreground"
                    >
                      <span className="w-4 shrink-0 text-right font-mono text-[10px] opacity-60">{idx + 1}</span>
                      <span>{s.heading}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>

            <Card className="space-y-8 p-6 sm:p-8">
              {sections
                ? sections.map((s, idx) => (
                    <section key={s.heading} id={slug(s.heading)} className="scroll-mt-24 space-y-2.5">
                      <h2 className="text-lg font-semibold text-foreground">
                        <span className="mr-2 font-mono text-sm text-primary/80">{String(idx + 1).padStart(2, "0")}</span>
                        {s.heading}
                      </h2>
                      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5">
                        {s.body}
                      </div>
                    </section>
                  ))
                : headings.map((h, idx) => (
                    <div key={h} id={slug(h)} className="scroll-mt-24 pb-3 last:border-b-0 last:pb-0">
                      <h2 className="text-sm font-semibold text-foreground">
                        {idx + 1}. {h}
                      </h2>
                    </div>
                  ))}
            </Card>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            {LEGAL_LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="panel !rounded-full px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-fill-secondary hover:text-foreground"
              >
                {l.label}
              </Link>
            ))}
          </div>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}
