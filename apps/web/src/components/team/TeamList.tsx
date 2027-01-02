"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Copy, Search, UserPlus } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { roleSummary, creditsText } from "@growth-os/shared";
import { createInvitationAction, revokeInvitationAction } from "@/app/(app)/settings/team/actions";
import type { CustomRole, TeamMember } from "./types";
import { ROLES, ROLE_INFO, STATUS_INFO, initials } from "./roles";

export interface InviteRow {
  id: string;
  email: string;
  role: string;
  customRoleId: string | null;
  expiresAt: string;
}

interface TeamListProps {
  members: TeamMember[];
  invites: InviteRow[];
  roles: CustomRole[];
  /** The plan includes custom roles, so they can be handed out. */
  canUseRoles: boolean;
  canManage: boolean;
  isOwner: boolean;
  /** Seats the plan allows; -1 is unlimited, null unknown. */
  seatLimit: number | null;
}

export function TeamList({ members, invites, roles, canUseRoles, canManage, isOwner, seatLimit }: TeamListProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [query, setQuery] = useState("");
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const q = query.trim().toLowerCase();
  const shown = q ? members.filter((m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)) : members;
  const seatsUsed = members.filter((m) => m.status !== "suspended").length;
  const full = seatLimit !== null && seatLimit !== -1 && seatsUsed >= seatLimit;
  const roleOptions: string[] = isOwner ? ["owner", ...ROLES] : [...ROLES];
  // A custom role is picked as "custom:<id>".
  const custom = new Map(roles.map((r) => [r.id, r]));
  const roleName = (builtIn: string, customRoleId: string | null) => (customRoleId && custom.get(customRoleId)?.name) || (ROLE_INFO[builtIn]?.label ?? builtIn);
  const choices = [
    ...roleOptions.map((r) => ({ value: r, label: ROLE_INFO[r]!.label, what: ROLE_INFO[r]!.what })),
    ...(canUseRoles ? roles.map((r) => ({ value: `custom:${r.id}`, label: r.name, what: r.description || roleSummary(r.levels) })) : []),
  ];

  function close() {
    setInviting(false);
    setLink(null);
    setEmail("");
  }

  function create(to: string, as: string, replace?: string) {
    startTransition(async () => {
      if (replace) {
        const gone = await revokeInvitationAction({ invitationId: replace });
        if (!gone.ok) return notify(gone.error.message, "error");
      }
      // with a custom role the database sets the built-in role underneath it; "viewer" is only a placeholder
      const customRoleId = as.startsWith("custom:") ? as.slice(7) : undefined;
      const res = await createInvitationAction({ email: to, role: (customRoleId ? "viewer" : as) as "editor", customRoleId });
      if (!res.ok) return notify(res.error.message, "error");
      setLink({ email: res.data.email, url: res.data.link });
      setInviting(true);
      router.refresh();
    });
  }

  function revoke(id: string) {
    startTransition(async () => {
      const res = await revokeInvitationAction({ invitationId: id });
      if (!res.ok) return notify(res.error.message, "error");
      notify("Invitation revoked.", "success");
      router.refresh();
    });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify("Link copied.", "success");
    } catch {
      notify("Could not copy. Select the link and copy it.", "error");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input className="input w-full !pl-9" placeholder="Search by name or email" aria-label="Search people" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex items-center gap-3">
          <p className="text-xs text-muted-foreground">
            {members.length} {members.length === 1 ? "person" : "people"}
            {seatLimit !== null && ` · ${seatsUsed} of ${seatLimit === -1 ? "unlimited" : seatLimit} seats used`}
          </p>
          {canManage && (
            <Button onClick={() => setInviting(true)} className="min-h-[40px] text-xs">
              <UserPlus className="h-4 w-4" /> Invite
            </Button>
          )}
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="Nobody matches that" hint="Try a different name or email." />
      ) : (
        <ul className="space-y-2">
          {shown.map((m) => {
            const status = STATUS_INFO[m.status] ?? STATUS_INFO.active!;
            return (
              <li key={m.userId}>
                <Link href={`/settings/team/${m.userId}`} className="card flex items-center gap-4 !p-4">
                  <span className="panel flex h-10 w-10 shrink-0 items-center justify-center !rounded-full !p-0 text-xs font-semibold text-foreground">
                    {initials(m.name, m.email)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {m.name || m.email || "Member"}
                      {m.isYou && <span className="ml-2 text-[11px] font-normal text-muted-foreground">(you)</span>}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{m.email}</span>
                  </span>
                  <span className="hidden w-24 shrink-0 truncate text-xs text-foreground md:block">{roleName(m.role, m.customRoleId)}</span>
                  {canManage && (
                    <>
                      <span className="hidden w-36 shrink-0 text-xs text-muted-foreground lg:block">
                        {m.creditCap === null ? `${creditsText(m.spentThisMonth)} used` : `${m.spentThisMonth} of ${creditsText(m.creditCap)}`}
                      </span>
                      <span className="hidden w-28 shrink-0 text-xs text-muted-foreground xl:block">
                        {m.lastActiveAt ? formatDistanceToNow(new Date(m.lastActiveAt), { addSuffix: true }) : "Not seen yet"}
                      </span>
                    </>
                  )}
                  <Badge tone={status.tone} className="shrink-0">
                    {status.label}
                  </Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {canManage && invites.length > 0 && (
        <Card className="space-y-3 p-5">
          <h2 className="text-base font-semibold text-foreground">Waiting to join</h2>
          <ul className="space-y-2">
            {invites.map((i) => (
              <li key={i.id} className="panel flex flex-wrap items-center justify-between gap-3 !p-3 text-xs">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">{i.email}</span>
                  <span className="text-muted-foreground">
                    {roleName(i.role, i.customRoleId)} · link expires {formatDistanceToNow(new Date(i.expiresAt), { addSuffix: true })}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Button variant="ghost" disabled={isPending} onClick={() => create(i.email, i.customRoleId ? `custom:${i.customRoleId}` : i.role, i.id)} className="min-h-[36px] text-xs">
                    New link
                  </Button>
                  <Button variant="ghost" disabled={isPending} onClick={() => revoke(i.id)} className="min-h-[36px] text-xs">
                    Revoke
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Modal open={inviting} onClose={close} title={link ? "Send them this link" : "Invite someone"} size="md">
        {link ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              No email is sent from here yet. Send this link to {link.email} yourself. It works once, for that address, and expires in 7 days.
            </p>
            <div className="flex gap-2">
              <input className="input w-full" readOnly value={link.url} aria-label="Invitation link" onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" onClick={() => copy(link.url)} className="min-h-[40px] text-xs">
                <Copy className="h-4 w-4" /> Copy
              </Button>
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="ghost" onClick={close} className="text-xs">
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              create(email.trim(), role);
            }}
          >
            {full && <p className="panel !p-3 text-xs text-destructive">All {seatLimit} seats are in use. They cannot join until you free one or upgrade.</p>}
            <div className="space-y-1.5">
              <label htmlFor="invite-email" className="text-xs font-semibold text-foreground">
                Email
              </label>
              <input id="invite-email" type="email" required maxLength={254} autoFocus className="input w-full" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-xs font-semibold text-foreground">Role</legend>
              <div className="max-h-[42vh] space-y-2 overflow-y-auto pr-1">
                {choices.map((c) => (
                  <label key={c.value} className={`panel flex cursor-pointer items-start gap-3 !p-3 ${role === c.value ? "ring-1 ring-primary/60" : ""}`}>
                    <input type="radio" name="role" value={c.value} checked={role === c.value} onChange={() => setRole(c.value)} className="mt-0.5 accent-primary" />
                    <span>
                      <span className="block text-xs font-semibold text-foreground">{c.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{c.what}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close} className="text-xs">
                Cancel
              </Button>
              <Button type="submit" loading={isPending} className="text-xs">
                Create invite link
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
