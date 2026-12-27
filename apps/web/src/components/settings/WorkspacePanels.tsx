"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Building, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { renameWorkspaceAction, setWorkspacePauseAction, setWorkspaceProfileAction } from "@/app/(app)/settings/actions";
import { ORG_KINDS, TEAM_SIZES, planAdvice, type OrgKind, type TeamSize } from "@growth-os/shared";

export function WorkspaceNamePanel({ name, facts, about }: { name: string; facts: { label: string; value: string }[]; about: { teamSize: string; kind: string } }) {
  const router = useRouter();
  const { notify } = useToast();
  const [draft, setDraft] = useState(name);
  const [isPending, startTransition] = useTransition();
  const changed = draft.trim() !== name && draft.trim().length > 0;
  const [teamSize, setTeamSize] = useState(about.teamSize);
  const [kind, setKind] = useState(about.kind);
  const aboutChanged = Boolean(teamSize && kind) && (teamSize !== about.teamSize || kind !== about.kind);
  const advice = planAdvice(teamSize);

  function saveAbout(e: React.FormEvent) {
    e.preventDefault();
    if (!aboutChanged) return;
    startTransition(async () => {
      const res = await setWorkspaceProfileAction({ teamSize: teamSize as TeamSize, kind: kind as OrgKind });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Saved.", "success");
        router.refresh();
      }
    });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!changed) return;
    startTransition(async () => {
      const res = await renameWorkspaceAction({ name: draft.trim() });
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify("Workspace renamed.", "success");
        router.refresh();
      }
    });
  }

  return (
    <Card className="space-y-4 p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Building className="h-4 w-4 text-primary" /> Workspace
      </h2>
      <form onSubmit={save} className="space-y-1.5">
        <label htmlFor="ws-name" className="text-xs font-semibold text-foreground">
          Workspace name
        </label>
        <div className="flex gap-2">
          <input id="ws-name" value={draft} maxLength={80} onChange={(e) => setDraft(e.target.value)} className="input w-full" />
          <Button type="submit" variant="ghost" disabled={!changed || isPending} className="min-h-[40px] text-xs">
            Save
          </Button>
        </div>
      </form>
      <form onSubmit={saveAbout} className="space-y-1.5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[8rem] flex-1 space-y-1.5 text-xs font-semibold text-foreground">
            People using it
            <select className="input w-full font-normal" value={teamSize} onChange={(e) => setTeamSize(e.target.value)}>
              <option value="" disabled>
                Choose
              </option>
              {TEAM_SIZES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-[12rem] flex-[2] space-y-1.5 text-xs font-semibold text-foreground">
            What describes you
            <select className="input w-full font-normal" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="" disabled>
                Choose
              </option>
              {ORG_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="ghost" disabled={!aboutChanged || isPending} className="min-h-[40px] text-xs">
            Save
          </Button>
        </div>
        {advice && <p className="text-xs text-muted-foreground">{advice.text}</p>}
      </form>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        {facts.map((f) => (
          <div key={f.label}>
            <dt className="text-xs font-semibold text-foreground">{f.label}</dt>
            <dd className="mt-0.5 text-muted-foreground">{f.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

const SWITCHES = [
  {
    what: "ai",
    label: "AI spending",
    question: "Pause AI spending?",
    on: "Writing, pictures, video and research can run and use credits.",
    off: "Nothing new uses credits. Work that already started finishes.",
    confirm: "Nobody in this workspace will be able to start anything that uses credits, and scheduled trend checks stop, until you turn it back on.",
  },
  {
    what: "publishing",
    label: "Publishing and auto-messages",
    question: "Pause publishing and auto-messages?",
    on: "Scheduled posts, website publishing and comment messages go out.",
    off: "Nothing goes out. Posts that fall due are marked failed so you can retry them; comment messages wait up to 7 days.",
    confirm: "Posts that fall due while this is off are not sent later by themselves: they are marked failed, and you retry or reschedule them. Comment messages wait and go out when you turn it on, if the comment is under 7 days old.",
  },
] as const;

export function PausePanel({ paused, canChange }: { paused: { ai: boolean; publishing: boolean }; canChange: boolean }) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [asking, setAsking] = useState<(typeof SWITCHES)[number] | null>(null);

  function set(what: "ai" | "publishing", pause: boolean, label: string) {
    startTransition(async () => {
      const res = await setWorkspacePauseAction({ what, paused: pause });
      setAsking(null);
      if (!res.ok) notify(res.error.message, "error");
      else {
        notify(`${label} ${res.data.paused ? "paused" : "resumed"}.`, "success");
        router.refresh();
      }
    });
  }

  return (
    <Card className="space-y-3 p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <ShieldCheck className="h-4 w-4 text-primary" /> Safety switches
      </h2>
      <p className="text-xs text-muted-foreground">
        Stop spending or stop anything going out, for the whole workspace.{canChange ? "" : " Only an owner or admin can change these."}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {SWITCHES.map((s) => {
          const isPaused = paused[s.what];
          return (
            <div key={s.what} className="panel space-y-2 !p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-foreground">{s.label}</p>
                <Badge tone={isPaused ? "orange" : "green"}>{isPaused ? "Paused" : "On"}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{isPaused ? s.off : s.on}</p>
              {canChange && (
                <Button
                  variant="ghost"
                  disabled={isPending}
                  onClick={() => (isPaused ? set(s.what, false, s.label) : setAsking(s))}
                  className="min-h-[36px] text-xs"
                >
                  {isPaused ? "Resume" : "Pause"}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={asking !== null}
        title={asking?.question ?? ""}
        message={asking?.confirm ?? ""}
        confirmLabel="Pause"
        destructive
        busy={isPending}
        onConfirm={() => asking && set(asking.what, true, asking.label)}
        onCancel={() => setAsking(null)}
      />
    </Card>
  );
}
