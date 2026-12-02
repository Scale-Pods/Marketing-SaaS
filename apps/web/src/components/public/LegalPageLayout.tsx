import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { LandingNav } from "@/components/landing/LandingNav";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { Card } from "@/components/ui/Card";

interface LegalPageLayoutProps {
  title: string;
  headings: string[];
}

export function LegalPageLayout({ title, headings }: LegalPageLayoutProps) {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <LandingNav />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-12 sm:px-6">
        <div
          role="note"
          className="flex items-center gap-2.5 rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3 text-xs font-semibold text-primary"
        >
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          <span>Draft: to be reviewed by our lawyer</span>
        </div>

        <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
          {title}
        </h1>

        <Card className="space-y-4 p-6">
          {headings.map((h, idx) => (
            <div
              key={h}
              className="border-b border-glass-border pb-3 last:border-b-0 last:pb-0"
            >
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
