"use client";

import { useState, useTransition } from "react";
import { Coins, Shield } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { setFeatureLevelAction, setMemberCreditCapAction } from "@/app/settings/team/matrix-actions";

type FeatureLevelOption = "none" | "view" | "edit" | "full";

interface MatrixMember {
  userId: string;
  name: string;
  email: string;
  role: string;
  isYou?: boolean;
}

interface AccessMatrixProps {
  members: MatrixMember[];
  features: { feature: string; level: string }[];
  canManage: boolean;
  /** What each member really has right now: userId, then feature, then level. */
  levels?: Record<string, Record<string, string>>;
  /** Monthly credit cap per member (a missing entry means unlimited). */
  initialCaps?: Record<string, number>;
}

const LEVELS: { value: FeatureLevelOption; label: string; hint: string }[] = [
  { value: "none", label: "None", hint: "None: cannot see or open this area" },
  { value: "view", label: "View", hint: "View: can read only" },
  { value: "edit", label: "Edit", hint: "Edit: can create and edit without spending credits" },
  { value: "full", label: "Full", hint: "Full: can spend credits" },
];

function formatFeatureName(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function defaultLevelForRole(role: string, yourLevel: string): FeatureLevelOption {
  if (role === "owner" || role === "admin") return "full";
  if (
    yourLevel === "none" ||
    yourLevel === "view" ||
    yourLevel === "edit" ||
    yourLevel === "full"
  ) {
    return yourLevel;
  }
  return "view";
}

export function AccessMatrix({
  members,
  features,
  canManage,
  levels,
  initialCaps,
}: AccessMatrixProps) {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [caps, setCaps] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initialCaps ?? {}).map(([id, n]) => [id, String(n)])),
  );

  if (members.length === 0 || features.length === 0) {
    return (
      <EmptyState
        icon={<Shield className="h-5 w-5" />}
        title="No access matrix available"
        hint="Feature permissions appear here once workspace members and features are loaded."
      />
    );
  }

  function handleLevelChange(
    userId: string,
    feature: string,
    level: FeatureLevelOption,
  ) {
    startTransition(async () => {
      const res = await setFeatureLevelAction({ userId, feature: feature as never, level });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Permission updated", "success");
    });
  }

  function handleCapSave(userId: string) {
    const raw = caps[userId]?.trim() ?? "";
    const parsed = raw === "" ? null : Number(raw);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
      notify("Enter a valid non-negative credit cap.", "error");
      return;
    }
    startTransition(async () => {
      const res = await setMemberCreditCapAction({ userId, monthlyCap: parsed });
      if (!res.ok) notify(res.error.message, "error");
      else notify("Credit cap updated", "success");
    });
  }

  return (
    <Card className="mt-6 space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 to-primary/5 text-primary">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-foreground">
              Feature access matrix
            </h2>
            <p className="text-xs text-muted-foreground">
              {canManage
                ? "Control what each teammate can see, edit, or spend credits on. Hover any picker for level meanings."
                : "Read-only view of workspace permissions (owners and admins can edit)."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
          {LEVELS.map((l) => (
            <span
              key={l.value}
              title={l.hint}
              className="rounded-full border border-glass-border bg-fill-tertiary/60 px-2.5 py-1"
            >
              <strong className="text-foreground">{l.label}:</strong>{" "}
              {l.hint.split(": ")[1]}
            </span>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[560px] space-y-2">
          {/* Header row */}
          <div
            className="grid items-center gap-3 px-4 py-2 text-xs font-semibold text-muted-foreground"
            style={{
              gridTemplateColumns: `minmax(180px, 1.2fr) repeat(${members.length}, minmax(150px, 1fr))`,
            }}
          >
            <span>Feature</span>
            {members.map((m) => (
              <div key={m.userId} className="min-w-0">
                <div className="flex items-center gap-1.5 text-foreground">
                  <span className="truncate">{m.name || m.email || "Member"}</span>
                  {m.isYou && <Badge tone="blue">You</Badge>}
                </div>
                <span className="text-[11px] font-normal text-muted-foreground capitalize">
                  {m.role}
                </span>
              </div>
            ))}
          </div>

          {/* Monthly credit cap row */}
          <div
            className="grid items-center gap-3 rounded-xl border border-glass-border bg-panel/70 px-4 py-3 text-xs"
            style={{
              gridTemplateColumns: `minmax(180px, 1.2fr) repeat(${members.length}, minmax(150px, 1fr))`,
            }}
          >
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <Coins className="h-3.5 w-3.5 text-primary" />
              Monthly credit cap
            </span>
            {members.map((m) => (
              <div key={m.userId}>
                {canManage ? (
                  <input
                    type="number"
                    min={0}
                    disabled={isPending}
                    value={caps[m.userId] ?? ""}
                    onChange={(e) =>
                      setCaps((prev) => ({
                        ...prev,
                        [m.userId]: e.target.value,
                      }))
                    }
                    onBlur={() => {
                      const was = initialCaps?.[m.userId];
                      const now = (caps[m.userId] ?? "").trim();
                      if (now !== (was === undefined ? "" : String(was))) handleCapSave(m.userId);
                    }}
                    placeholder="Unlimited"
                    aria-label={`Monthly credit cap for ${m.name || m.email}`}
                    className="min-h-[36px] w-28 rounded-lg border border-glass-border bg-background/60 px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  />
                ) : (
                  <span className="text-muted-foreground">Unlimited</span>
                )}
              </div>
            ))}
          </div>

          {/* Feature rows */}
          {features.map((f) => (
            <div
              key={f.feature}
              className="grid items-center gap-3 rounded-xl border border-glass-border bg-panel/50 px-4 py-2.5 text-xs transition-colors hover:bg-panel/80"
              style={{
                gridTemplateColumns: `minmax(180px, 1.2fr) repeat(${members.length}, minmax(150px, 1fr))`,
              }}
            >
              <span className="font-medium text-foreground">
                {formatFeatureName(f.feature)}
              </span>

              {members.map((m) => {
                const stored = levels?.[m.userId]?.[f.feature];
                const currentVal = (
                  stored === "none" || stored === "view" || stored === "edit" || stored === "full"
                    ? stored
                    : m.isYou
                      ? (f.level as FeatureLevelOption)
                      : defaultLevelForRole(m.role, f.level)
                ) as FeatureLevelOption;
                return (
                  <div key={m.userId}>
                    {canManage ? (
                      <select
                        aria-label={`${formatFeatureName(f.feature)} access for ${m.name || m.email}`}
                        defaultValue={currentVal}
                        disabled={isPending}
                        title="None: hidden · View: read only · Edit: create & edit · Full: can spend credits"
                        onChange={(e) =>
                          handleLevelChange(
                            m.userId,
                            f.feature,
                            e.target.value as FeatureLevelOption,
                          )
                        }
                        className="min-h-[36px] w-full max-w-[160px] rounded-lg border border-glass-border bg-background/60 px-2.5 py-1 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        {LEVELS.map((l) => (
                          <option key={l.value} value={l.value} title={l.hint}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Badge
                        tone={
                          currentVal === "full"
                            ? "green"
                            : currentVal === "edit"
                              ? "blue"
                              : "grey"
                        }
                        title={LEVELS.find((l) => l.value === currentVal)?.hint}
                        className="capitalize"
                      >
                        {currentVal}
                      </Badge>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
