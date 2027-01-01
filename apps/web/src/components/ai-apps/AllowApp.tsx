"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { AI_APP_RIGHTS, type AiAppRights, type ConnectRequest } from "@growth-os/shared";
import { allowAppAction } from "@/app/connect-ai/actions";
import { Button } from "@/components/ui/Button";

interface Workspace {
  id: string;
  name: string;
  viewer: boolean;
  off: boolean;
}

export function AllowApp({ app, email, request, workspaces, refuse }: { app: { name: string; host: string; back: string }; email: string; request: ConnectRequest; workspaces: Workspace[]; refuse: string }) {
  const [orgId, setOrgId] = useState((workspaces.find((w) => !w.off) ?? workspaces[0]!).id);
  const [wanted, setWanted] = useState<AiAppRights>("prepare");
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [isPending, startTransition] = useTransition();
  // Until the page is ready a choice would be shown but not kept, and the app would get other rights than the ones picked.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const workspace = workspaces.find((w) => w.id === orgId)!;
  const rights = workspace.viewer ? "look" : wanted;

  const allow = () =>
    startTransition(async () => {
      setError(null);
      const r = await allowAppAction({ request, orgId, rights, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if ("error" in r) return setError(r.error);
      setGone(true);
      window.location.assign(r.to);
    });

  return (
    <div className="w-full max-w-md space-y-5">
      <div>
        <h1 className="break-words text-2xl font-semibold tracking-tighter text-foreground">Let {app.name} use Growth OS?</h1>
        <p className="mt-1.5 break-words text-sm text-muted-foreground">
          It comes from <strong className="text-foreground">{app.host}</strong>{app.back !== app.host && <> and sends you back to <strong className="text-foreground">{app.back}</strong></>}. Only continue if you started this yourself.
        </p>
      </div>

      {workspaces.length > 1 && (
        <label className="block space-y-1.5 text-sm font-medium text-foreground">
          Workspace
          <select value={orgId} disabled={!ready} onChange={(e) => setOrgId(e.target.value)} className="input w-full">
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
      )}

      <fieldset className="space-y-2" disabled={!ready}>
        <legend className="mb-1.5 text-sm font-medium text-foreground">What may it do{workspaces.length === 1 ? ` in ${workspace.name}` : ""}?</legend>
        {AI_APP_RIGHTS.map((r) => {
          const shut = workspace.viewer && r.id !== "look";
          return (
            <label key={r.id} className={`panel flex cursor-pointer items-start gap-3 !p-3 ${rights === r.id ? "ring-2 ring-primary" : ""} ${shut ? "cursor-not-allowed opacity-50" : ""}`}>
              <input type="radio" name="rights" value={r.id} checked={rights === r.id} disabled={shut} onChange={() => setWanted(r.id)} className="mt-1 accent-primary" />
              <span>
                <span className="block text-sm font-semibold text-foreground">{r.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{r.text}</span>
              </span>
            </label>
          );
        })}
        {workspace.viewer && <p className="text-xs text-muted-foreground">You are a viewer in this workspace, so an app can only look things up.</p>}
      </fieldset>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span>It never gets your password, and never more than your own access. What it reads is sent to {app.name}. You can remove it at any time in Settings, AI apps.</span>
      </p>

      {(error || workspace.off) && (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {error ?? "AI apps are switched off in this workspace. An owner or admin can change that in Settings, AI apps."}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={allow} disabled={!ready || isPending || gone || workspace.off} loading={isPending || gone}>Allow</Button>
        <a href={refuse} className="btn-ghost inline-flex min-h-[40px] items-center text-sm">Cancel</a>
      </div>
      <p className="break-all text-xs text-muted-foreground">Signed in as {email}.</p>
    </div>
  );
}
