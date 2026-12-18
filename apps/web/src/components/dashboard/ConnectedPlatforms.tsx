import React from "react";
import Link from "next/link";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { DASHBOARD_PLATFORMS } from "@/lib/dashboard-data";

export function ConnectedPlatforms({ live }: { live: string[] }) {
  // Anything else that is connected (X, say) is listed after the usual four.
  const platforms = [...DASHBOARD_PLATFORMS, ...live.filter((p) => !(DASHBOARD_PLATFORMS as readonly string[]).includes(p))];
  return (
    <div className="panel p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-medium text-foreground">Connected platforms</h2>
        <Link href="/settings/channels" className="text-xs text-primary hover:underline">
          Manage
        </Link>
      </div>
      <div className="space-y-2.5">
        {platforms.map((p) => (
          <div key={p} className="flex items-center justify-between">
            <PlatformBadge platform={p} size="sm" />
            {live.includes(p) ? (
              <span className="badge">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                Live
              </span>
            ) : (
              <span className="text-[10px] text-muted-foreground">Off</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
