"use client";

import { useState, useTransition } from "react";
import { formatDistanceToNow } from "date-fns";
import { Bot, Check, Copy } from "lucide-react";
import { aiAppRights, type AiAppRights } from "@growth-os/shared";
import { allowAiAppsAction, removeAiAppAction } from "@/app/(app)/settings/ai-apps/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

export interface AiApp {
  id: string;
  name: string;
  host: string;
  rights: AiAppRights;
  connectedAt: string;
  lastUsedAt: string | null;
  /** Null for one's own. */
  who: string | null;
}

const ago = (at: string) => formatDistanceToNow(new Date(at), { addSuffix: true });

export function AiAppsView({ address, on, manager, apps }: { address: string; on: boolean; manager: boolean; apps: AiApp[] }) {
  const { notify } = useToast();
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("Copying did not work. Select the address and copy it.", "error");
    }
  };
  const remove = (a: AiApp) =>
    startTransition(async () => {
      const r = await removeAiAppAction({ id: a.id });
      setAsking(null);
      notify(r.ok ? `${a.name} can no longer use Growth OS.` : r.error.message, r.ok ? "success" : "error");
    });
  const flip = () =>
    startTransition(async () => {
      const r = await allowAiAppsAction({ on: !on });
      notify(r.ok ? (r.data.on ? "People can connect AI apps." : "AI apps are switched off. None of them works now.") : r.error.message, r.ok ? "success" : "error");
    });

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <h2 className="text-base font-semibold text-foreground">Connect an app</h2>
        {on ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 break-all rounded-lg border border-border bg-fill-secondary px-3 py-2 text-sm text-foreground">{address}</code>
              <Button type="button" variant="ghost" onClick={copy} className="min-h-[40px] text-xs">
                {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} {copied ? "Copied" : "Copy the address"}
              </Button>
            </div>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground marker:text-primary">
              <li>In Claude, open <strong className="text-foreground">Customize, Connectors</strong>, press <strong className="text-foreground">Add</strong> and choose <strong className="text-foreground">Add custom connector</strong>. In a Claude team, an owner adds it once for everyone.</li>
              <li>Paste the address above, continue, and press <strong className="text-foreground">Connect</strong>.</li>
              <li>You come back here to choose the workspace and what Claude may do. Then ask Claude, for example: “Where am I in Growth OS, and what should I do next?”</li>
            </ol>
            <p className="text-xs text-muted-foreground">Another AI app works the same way if it can add a remote MCP server.</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">AI apps are switched off in this workspace.{manager ? "" : " An owner or admin can switch them on."}</p>
        )}
      </Card>

      <Card className="space-y-3 p-5">
        <h2 className="text-base font-semibold text-foreground">Connected apps</h2>
        {apps.length === 0 ? (
          <p className="text-sm text-muted-foreground">No app is connected yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {apps.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 items-start gap-3">
                  <Bot className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-foreground">{a.name} <span className="font-normal text-muted-foreground">from {a.host}</span></p>
                    <p className="text-xs text-muted-foreground">{a.who ? `${a.who}. ` : ""}{aiAppRights(a.rights).label}. {a.lastUsedAt ? `Last used ${ago(a.lastUsedAt)}` : `Connected ${ago(a.connectedAt)}, not used yet`}.</p>
                  </div>
                </div>
                {asking === a.id ? (
                  <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Remove ${a.name}?`}>
                    <Button type="button" onClick={() => remove(a)} disabled={isPending} loading={isPending} className="min-h-[36px] text-xs">Yes, remove it</Button>
                    <Button type="button" variant="ghost" onClick={() => setAsking(null)} disabled={isPending} className="min-h-[36px] text-xs">Keep it</Button>
                  </div>
                ) : (
                  <Button type="button" variant="ghost" onClick={() => setAsking(a.id)} disabled={isPending} aria-label={`Remove ${a.name}`} className="min-h-[36px] text-xs">Remove</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {manager && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h2 className="text-base font-semibold text-foreground">AI apps in this workspace</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{on ? "Everyone here can connect an AI app with their own access. What the app reads is sent to the company behind it." : "Nobody can connect one, and those connected before do not work."}</p>
          </div>
          <Button type="button" variant="ghost" onClick={flip} disabled={isPending} className="min-h-[40px] text-xs">{on ? "Switch off" : "Switch on"}</Button>
        </Card>
      )}
    </div>
  );
}
