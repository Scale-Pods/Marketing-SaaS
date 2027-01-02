"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Ban, ChevronLeft, Crown, Eye, Trash2, UserCheck } from "lucide-react";
import { ACCESS_FEATURES, ACCESS_GROUPS, differsFromRole, fallbackLevel, isCustomised, roleSummary, offeredLevels, shownLevel, type AccessLevelName, creditsText } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { changeMemberRoleAction, removeMemberAction, setMemberStatusAction, startViewAsAction, transferOwnershipAction } from "@/app/(app)/settings/team/actions";
import { setFeatureLevelAction, setMemberCreditCapAction } from "@/app/(app)/settings/team/matrix-actions";
import { assignRoleAction } from "@/app/(app)/settings/team/role-actions";
import type { CustomRole, TeamMember } from "./types";
import { ROLES, ROLE_INFO, STATUS_INFO } from "./roles";

const LEVEL_LABEL: Record<AccessLevelName, string> = { none: "None", view: "View", edit: "Edit", full: "Full" };

type Outcome = { ok: true } | { ok: false; error: { message: string } };

interface MemberAccessProps {
  member: TeamMember;
  roles: CustomRole[];
  canUseRoles: boolean;
  canManage: boolean;
  viewerIsOwner: boolean;
}

export function MemberAccess({ member, roles, canUseRoles, canManage, viewerIsOwner }: MemberAccessProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [cap, setCap] = useState(member.creditCap === null ? "" : String(member.creditCap));
  const [asking, setAsking] = useState<"remove" | "owner" | "role" | null>(null);
  // A custom role is picked as "custom:<id>".
  const [nextRole, setNextRole] = useState(member.role);
  const custom = roles.find((r) => r.id === member.customRoleId);
  const current = custom ? `custom:${custom.id}` : member.role;
  const nextCustom = nextRole.startsWith("custom:") ? roles.find((r) => `custom:${r.id}` === nextRole) : undefined;
  const nextName = nextCustom?.name ?? ROLE_INFO[nextRole]?.label ?? nextRole;
  // Nobody gives an owner a custom role directly: ownership is handed over first.
  const offerCustom = canUseRoles && member.role !== "owner" ? roles : custom ? [custom] : [];

  const name = member.name || member.email || "This person";
  const status = STATUS_INFO[member.status] ?? STATUS_INFO.active!;
  // The database decides; these only avoid offering what it would refuse.
  const editable = canManage && !member.isYou && (viewerIsOwner || !["owner", "admin"].includes(member.role));
  const roleOptions: string[] = viewerIsOwner ? ["owner", ...ROLES] : [...ROLES];
  const customised = custom ? differsFromRole(custom.levels, member.levels) : isCustomised(member.role, member.levels);

  function run(action: () => Promise<Outcome>, done: string, after?: () => void) {
    startTransition(async () => {
      const res = await action();
      setAsking(null);
      if (!res.ok) return notify(res.error.message, "error");
      notify(done, "success");
      if (after) after();
      else router.refresh();
    });
  }

  function saveCap() {
    const raw = cap.trim();
    const value = raw === "" ? null : Number(raw);
    if (value !== null && (!Number.isInteger(value) || value < 0)) return notify("Enter a whole number of credits, or leave it empty.", "error");
    if (value === member.creditCap) return;
    run(() => setMemberCreditCapAction({ userId: member.userId, monthlyCap: value }), "Monthly limit saved.");
  }

  return (
    <div className="space-y-5">
      <Link href="/settings/team" className="btn-ghost inline-flex min-h-[36px] w-fit items-center gap-1 text-xs">
        <ChevronLeft className="h-4 w-4" /> All people
      </Link>

      <PageHeader
        title={member.name || member.email || "Member"}
        subtitle={member.email}
        badge={
          <span className="flex gap-2">
            <Badge tone={status.tone}>{status.label}</Badge>
            {member.role === "owner" && <Badge tone="grey">Owner</Badge>}
            {custom && <Badge tone="blue">{custom.name}</Badge>}
            {member.isYou && <Badge tone="grey">You</Badge>}
          </span>
        }
      />

      {!editable && (
        <p className="panel !p-3 text-xs text-muted-foreground">
          {member.isYou
            ? "You cannot change your own access. Another owner or admin can."
            : canManage
              ? "Only the owner can change an owner or an admin."
              : "Only owners and admins can change access."}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <Card className="space-y-3 p-5">
            <label htmlFor="member-role" className="text-xs font-semibold text-foreground">
              Role
            </label>
            <select
              id="member-role"
              className="input w-full"
              value={current}
              disabled={!editable || isPending}
              onChange={(e) => {
                setNextRole(e.target.value);
                setAsking("role");
              }}
            >
              {[...new Set([...(custom ? [] : [member.role]), ...roleOptions])].map((r) => (
                <option key={r} value={r}>
                  {ROLE_INFO[r]?.label ?? r}
                </option>
              ))}
              {offerCustom.length > 0 && (
                <optgroup label="Your roles">
                  {offerCustom.map((r) => (
                    <option key={r.id} value={`custom:${r.id}`}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <p className="text-xs text-muted-foreground">{custom ? custom.description || roleSummary(custom.levels) : ROLE_INFO[member.role]?.what}</p>

            <label htmlFor="member-cap" className="block pt-2 text-xs font-semibold text-foreground">
              Monthly credit limit
            </label>
            <input
              id="member-cap"
              type="number"
              min={0}
              className="input w-full"
              placeholder="No limit"
              value={cap}
              disabled={!editable || isPending}
              onChange={(e) => setCap(e.target.value)}
              onBlur={saveCap}
              onKeyDown={(e) => e.key === "Enter" && saveCap()}
            />
            {canManage && <p className="text-xs text-muted-foreground">{creditsText(member.spentThisMonth)} used this month.</p>}
          </Card>

          <Card className="space-y-3 p-5">
            <p className="text-xs font-semibold text-foreground">Access to this workspace</p>
            <p className="text-xs text-muted-foreground">{status.hint}</p>
            {canManage && (
              <p className="text-xs text-muted-foreground">
                Last active {member.lastActiveAt ? formatDistanceToNow(new Date(member.lastActiveAt), { addSuffix: true }) : "not seen yet"}.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {editable && (
                <Button
                  variant="ghost"
                  disabled={isPending}
                  className="min-h-[36px] text-xs"
                  onClick={() =>
                    run(
                      () => setMemberStatusAction({ userId: member.userId, status: member.status === "suspended" ? "active" : "suspended" }),
                      member.status === "suspended" ? "Restored. They have access again." : "Suspended. They lose access on their next request.",
                    )
                  }
                >
                  {member.status === "suspended" ? <UserCheck className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                  {member.status === "suspended" ? "Restore" : "Suspend"}
                </Button>
              )}
              {viewerIsOwner && !member.isYou && member.status === "active" && (
                <>
                  <Button
                    variant="ghost"
                    disabled={isPending}
                    className="min-h-[36px] text-xs"
                    onClick={() => run(() => startViewAsAction({ userId: member.userId }), `Showing the app as ${name}.`, () => router.push("/dashboard"))}
                  >
                    <Eye className="h-4 w-4" /> View as
                  </Button>
                  {member.role !== "owner" && (
                    <Button variant="ghost" disabled={isPending} className="min-h-[36px] text-xs" onClick={() => setAsking("owner")}>
                      <Crown className="h-4 w-4" /> Make owner
                    </Button>
                  )}
                </>
              )}
            </div>
          </Card>

          {editable && (
            <Card className="space-y-3 p-5">
              <p className="text-xs font-semibold text-destructive">Remove from the workspace</p>
              <p className="text-xs text-muted-foreground">Their work stays. Suspend instead if they may come back.</p>
              <Button variant="ghost" disabled={isPending} className="min-h-[36px] text-xs" onClick={() => setAsking("remove")}>
                <Trash2 className="h-4 w-4" /> Remove
              </Button>
            </Card>
          )}
        </div>

        <Card className="space-y-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-foreground">What they can reach</h2>
              <p className="text-xs text-muted-foreground">Each level includes the ones before it. Changes save at once.</p>
            </div>
            {customised && (
              <div className="flex items-center gap-2">
                <Badge tone="blue">Customised</Badge>
                {editable && (
                  <Button
                    variant="ghost"
                    disabled={isPending}
                    className="min-h-[36px] text-xs"
                    onClick={() =>
                      run(
                        () => (custom ? assignRoleAction({ userId: member.userId, roleId: custom.id }) : changeMemberRoleAction({ userId: member.userId, role: member.role as "editor" })),
                        "Back to the role's usual access.",
                      )
                    }
                  >
                    Reset to role
                  </Button>
                )}
              </div>
            )}
          </div>

          {ACCESS_GROUPS.map((group) => (
            <div key={group} className="space-y-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{group}</p>
              {ACCESS_FEATURES.filter((f) => f.group === group).map((f) => {
                const level = shownLevel(member.levels[f.key] ?? fallbackLevel(member.role), f);
                return (
                  <div key={f.key} className="panel flex flex-wrap items-center justify-between gap-3 !p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground">{f.label}</p>
                      <p className="text-[11px] text-muted-foreground">{level === "none" ? "Cannot open it" : f.levels[level]}</p>
                    </div>
                    <div className="flex shrink-0 gap-1" role="group" aria-label={`${f.label} access for ${name}`}>
                      {offeredLevels(f).map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={level === option}
                          disabled={!editable || isPending}
                          onClick={() =>
                            level !== option &&
                            run(() => setFeatureLevelAction({ userId: member.userId, feature: f.key as never, level: option }), `${f.label}: ${LEVEL_LABEL[option]}.`)
                          }
                          className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
                            level === option ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "text-muted-foreground hover:bg-fill-tertiary"
                          }`}
                        >
                          {LEVEL_LABEL[option]}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </Card>
      </div>

      <ConfirmDialog
        open={asking !== null}
        title={asking === "remove" ? `Remove ${name}?` : asking === "owner" ? `Make ${name} the owner?` : `Make ${name} ${nextName}?`}
        message={
          asking === "remove"
            ? "They lose access to this workspace immediately. Their work stays."
            : asking === "owner"
              ? "They become the owner, with full access to billing and every setting. You become an admin. Only they can undo this, and they will be asked to set up two-factor sign-in if they have not."
              : `${nextCustom ? roleSummary(nextCustom.levels) : (ROLE_INFO[nextRole]?.what ?? "")} Their access to each screen goes back to what this role gives.`
        }
        confirmLabel={asking === "remove" ? "Remove" : asking === "owner" ? "Transfer ownership" : "Change role"}
        destructive={asking !== "role"}
        busy={isPending}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking === "remove") run(() => removeMemberAction({ userId: member.userId }), `${name} removed.`, () => router.push("/settings/team"));
          else if (asking === "owner") run(() => transferOwnershipAction({ newOwnerId: member.userId }), "Ownership transferred. You are now an admin.");
          else run(() => (nextCustom ? assignRoleAction({ userId: member.userId, roleId: nextCustom.id }) : changeMemberRoleAction({ userId: member.userId, role: nextRole as "editor" })), "Role updated.");
        }}
      />
    </div>
  );
}
