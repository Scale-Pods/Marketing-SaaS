import Link from "next/link";
import { AlertCircle } from "lucide-react";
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

export function LegalPageLayout({ title, headings = [], sections, updated }: LegalPageLayoutProps) {
  return (
    <div className="min-h-screen flex flex-col text-foreground">
      <LandingNav />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-12 sm:px-6">
        {!sections && (
          <div
            role="note"
            className="flex items-center gap-2.5 panel !bg-primary/10 px-4 py-3 text-xs font-semibold text-primary"
          >
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            <span>Draft: to be reviewed by our lawyer</span>
          </div>
        )}

        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            {title}
          </h1>
          {sections && updated && <p className="text-xs text-muted-foreground">Last updated: {updated}</p>}
        </div>

        <Card className="space-y-6 p-6">
          {sections
            ? sections.map((s, idx) => (
                <section key={s.heading} className="space-y-2.5">
                  <h2 className="text-base font-semibold text-foreground">
                    {idx + 1}. {s.heading}
                  </h2>
                  <div className="space-y-3 text-sm leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5">
                    {s.body}
                  </div>
                </section>
              ))
            : headings.map((h, idx) => (
                <div key={h} className="pb-3 last:border-b-0 last:pb-0">
                  <h2 className="text-sm font-semibold text-foreground">
                    {idx + 1}. {h}
                  </h2>
                </div>
              ))}
        </Card>

        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
          <Link href="/legal/terms" className="hover:text-foreground">Terms</Link>
          <Link href="/legal/privacy" className="hover:text-foreground">Privacy</Link>
          <Link href="/legal/sub-processors" className="hover:text-foreground">Sub-processors</Link>
          <Link href="/legal/security" className="hover:text-foreground">Security</Link>
          <Link href="/legal/data-deletion" className="hover:text-foreground">Data deletion</Link>
          <Link href="/legal/contact" className="hover:text-foreground">Contact</Link>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}
