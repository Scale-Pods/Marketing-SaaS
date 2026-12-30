import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/Card";

/** The end of a step: what comes next, and the way there. */
export function NextUp({ title, text, label, href, children }: { title: string; text: string; label: string; href: string; children?: React.ReactNode }) {
  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{text}</p>
        </div>
        <Link href={href} className="btn-primary inline-flex items-center gap-1.5 text-xs !px-4 !py-2">
          {label} <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      {children}
    </Card>
  );
}
