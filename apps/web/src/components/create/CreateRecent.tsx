import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Film, Image as ImageIcon, Layers, Lightbulb } from "lucide-react";
import type { CreateDraft } from "@growth-os/db";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";

const STATUS: Record<CreateDraft["status"], { label: string; tone: BadgeTone }> = {
  thinking: { label: "Thinking", tone: "blue" },
  ready: { label: "Pick an idea", tone: "blue" },
  making: { label: "Being made", tone: "blue" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Not made", tone: "orange" },
};

export type RecentDraft = Pick<CreateDraft, "id" | "status" | "ask" | "ideas" | "picked" | "created_at"> & { thumb: string | null };

/** What was asked for before, newest first. Nothing that was paid for is lost by leaving the page. */
export function CreateRecent({ drafts }: { drafts: RecentDraft[] }) {
  if (drafts.length === 0) return null;
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-xs font-semibold text-foreground">Recent</h2>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
        {drafts.map((d) => {
          const idea = d.picked === null ? null : d.ideas[d.picked];
          const Icon = !idea ? Lightbulb : idea.format === "slides" ? Layers : idea.format === "video" || idea.format === "motion" ? Film : ImageIcon;
          return (
            <Link key={d.id} href={`/create?draft=${d.id}`} className="overflow-hidden rounded-xl border border-border bg-fill-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <div className="flex aspect-square w-full items-center justify-center">{d.thumb ? <img src={d.thumb} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Icon className="h-5 w-5 text-muted-foreground" />}</div>
              <div className="space-y-1 px-2.5 py-2">
                <div className="truncate text-xs font-medium text-foreground">{idea?.title ?? d.ask}</div>
                <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                <div className="truncate text-[10px] text-muted-foreground">{formatDistanceToNow(new Date(d.created_at), { addSuffix: true })}</div>
              </div>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
