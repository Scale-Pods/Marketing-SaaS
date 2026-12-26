"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageCircle, Power } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useCan } from "@/components/Permissions";
import { toggleAutomationAction } from "@/app/(app)/automations/actions";

export interface SettingsAutomation {
  id: string;
  label: string;
  keywords: string[];
  message: string;
  external: boolean;
  pausedReason: string | null;
}

/** The switched-on comment automations of the active brand, with the same "switch off" the internal tool had here. */
export function AutomationsPanel({ rules, brandName }: { rules: SettingsAutomation[]; brandName: string | null }) {
  const router = useRouter();
  const { notify } = useToast();
  const edit = useCan("leads", "edit");
  const [isPending, startTransition] = useTransition();

  function switchOff(id: string) {
    startTransition(async () => {
      const res = await toggleAutomationAction({ automationId: id, enabled: false });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Automation switched off.", "success");
        router.refresh();
      }
    });
  }

  return (
    <Card className="space-y-3 p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <MessageCircle className="h-4 w-4 text-primary" /> Comment automations
      </h2>
      <p className="text-xs text-muted-foreground">
        Sends a private message to anyone who comments a keyword on an Instagram post{brandName ? ` of ${brandName}` : ""}.
      </p>
      {rules.length === 0 ? (
        <p className="text-xs text-muted-foreground">None switched on.</p>
      ) : (
        <ul className="space-y-2">
          {rules.map((r) => (
            <li key={r.id} className="panel flex items-center justify-between gap-3 !p-3 text-xs">
              <div className="min-w-0 space-y-0.5">
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span className="truncate">{r.label}</span>
                  {r.external && <Badge tone="blue" className="shrink-0 whitespace-nowrap">By link</Badge>}
                </p>
                <p className="truncate text-muted-foreground">
                  {r.keywords.join(", ")}: {r.message}
                </p>
                {r.pausedReason && <p className="text-destructive">Paused: {r.pausedReason}</p>}
              </div>
              <Button variant="ghost" disabled={isPending || !edit.allowed} title={edit.reason ?? undefined} onClick={() => switchOff(r.id)} className="min-h-[36px] shrink-0 text-xs">
                <Power className="h-3.5 w-3.5" /> Switch off
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Link href="/automations" className="btn-ghost inline-flex min-h-[40px] items-center text-xs">
          Manage automations
        </Link>
        {edit.allowed && (
          <Link href="/automations?from=link" className="btn-ghost inline-flex min-h-[40px] items-center text-xs">
            Use a post already on Instagram
          </Link>
        )}
      </div>
    </Card>
  );
}
