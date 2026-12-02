"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight, Lock, ShieldCheck } from "lucide-react";
import type { AuditLog } from "@growth-os/db";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";

interface AuditLogViewProps {
  canView: boolean;
  logs: AuditLog[];
  actorsById: Record<string, { name: string; email: string }>;
}

const PAGE_SIZE = 20;

const INPUT_CLASS =
  "min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function AuditLogView({
  canView,
  logs,
  actorsById,
}: AuditLogViewProps) {
  const [personFilter, setPersonFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const actorOptions = useMemo(() => {
    const ids = Array.from(
      new Set(logs.map((l) => l.actor_id).filter((x): x is string => Boolean(x))),
    );
    return ids.map((id) => ({
      id,
      label: actorsById[id]?.name || actorsById[id]?.email || id.slice(0, 8),
    }));
  }, [logs, actorsById]);

  const actionOptions = useMemo(
    () => Array.from(new Set(logs.map((l) => l.action))).sort(),
    [logs],
  );

  const filtered = useMemo(() => {
    return logs.filter((l) => {
      if (personFilter !== "all" && l.actor_id !== personFilter) return false;
      if (actionFilter !== "all" && l.action !== actionFilter) return false;
      if (fromDate && l.created_at.slice(0, 10) < fromDate) return false;
      if (toDate && l.created_at.slice(0, 10) > toDate) return false;
      return true;
    });
  }, [logs, personFilter, actionFilter, fromDate, toDate]);

  if (!canView) {
    return (
      <EmptyState
        icon={<Lock className="h-5 w-5" />}
        title="Owners and admins only"
        hint="Only workspace owners and admins can view the security audit log."
      />
    );
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
  );

  return (
    <div className="space-y-5">
      <Card className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4 sm:p-5">
        <div className="space-y-1">
          <label htmlFor="audit-person" className="text-xs font-semibold text-foreground">
            Person
          </label>
          <select
            id="audit-person"
            value={personFilter}
            onChange={(e) => {
              setPersonFilter(e.target.value);
              setPage(1);
            }}
            className={INPUT_CLASS}
          >
            <option value="all">All people</option>
            {actorOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-action" className="text-xs font-semibold text-foreground">
            Action
          </label>
          <select
            id="audit-action"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className={INPUT_CLASS}
          >
            <option value="all">All actions</option>
            {actionOptions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-from" className="text-xs font-semibold text-foreground">
            From date
          </label>
          <input
            id="audit-from"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-to" className="text-xs font-semibold text-foreground">
            To date
          </label>
          <input
            id="audit-to"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className={INPUT_CLASS}
          />
        </div>
      </Card>

      {pageItems.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title="No audit events match"
          hint="Sign-ins, role changes, invites, plan updates, publishing, and deletions appear here."
        />
      ) : (
        <Card className="space-y-3 p-4 sm:p-5">
          <div className="space-y-2">
            {pageItems.map((log) => {
              const actor = log.actor_id ? actorsById[log.actor_id] : null;
              const actorLabel =
                actor?.name || actor?.email || (log.actor_id ? log.actor_id.slice(0, 8) : "System");

              return (
                <div
                  key={log.id}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-glass-border bg-panel/50 px-4 py-3 text-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="blue">{log.action}</Badge>
                      <span className="font-semibold text-foreground">
                        {actorLabel}
                      </span>
                      {log.target_type && (
                        <span className="text-muted-foreground">
                          &rarr; {log.target_type}
                        </span>
                      )}
                    </div>
                    {log.ip && (
                      <p className="text-[11px] text-muted-foreground">
                        IP: {log.ip}
                      </p>
                    )}
                  </div>

                  <span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                    {format(new Date(log.created_at), "MMM d, yyyy · h:mm a")}
                  </span>
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-glass-border pt-3 text-xs">
              <span className="text-muted-foreground">
                Page {safePage} of {totalPages} ({filtered.length} events)
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[36px]"
                >
                  <ChevronLeft className="mr-1 h-3.5 w-3.5" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[36px]"
                >
                  Next
                  <ChevronRight className="ml-1 h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
