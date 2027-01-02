import { Sparkles } from "lucide-react";

export interface ChangeAsk {
  id: string;
  note: string;
  /** Why it could not be done. */
  failed: string | null;
}

/** Where a post sits in its conversation. */
export interface Turn {
  /** The first post of a request shows what was asked; another idea of the same request does not repeat it. */
  showAsk: boolean;
  /** What was said since the post before. */
  notes: string[];
  changes: ChangeAsk[];
  skill: string | null;
  agent: string;
  last: boolean;
}

/** What the person said. */
export function UserBubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] space-y-1.5 rounded-3xl rounded-br-md bg-fill-secondary px-4 py-2.5 text-sm text-foreground sm:max-w-[70%]">{children}</div>
    </div>
  );
}

/** What the agent answers with: ideas, the steps as they happen, the finished post. */
export function AgentTurn({ name, action, children }: { name: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/20 text-primary">
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
        </span>
        {name}
        <span className="ml-auto font-normal">{action}</span>
      </div>
      {children}
    </div>
  );
}
