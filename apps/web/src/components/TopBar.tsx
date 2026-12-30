"use client";

import { Menu, LogOut } from "lucide-react";
import { ThemeToggle } from "./ThemeToggle";
import { CreditsPill } from "./CreditsPill";
import { NotificationBell } from "./NotificationBell";
import { RouteProgress } from "./loading/RouteProgress";
import { logout } from "@/app/auth/actions";
import type { Organization, Brand, Profile, OrgRole } from "@growth-os/db";

interface TopBarProps {
  currentOrg: Organization;
  currentBrand: Brand | null;
  profile: Profile | null;
  userEmail?: string;
  userRole: OrgRole;
  onMobileOpen: () => void;
}

/** Role label colour: the people who can change things in sage, those who work in it in blue, the rest neutral. */
const ROLE_COLOR: Record<OrgRole, string> = {
  owner: "var(--accent-green)",
  admin: "var(--accent-green)",
  editor: "var(--accent-blue)",
  reviewer: "var(--accent-blue)",
  viewer: "var(--text-secondary)",
};

export function TopBar({
  currentOrg,
  currentBrand,
  profile,
  userEmail,
  userRole,
  onMobileOpen,
}: TopBarProps) {
  const displayName = profile?.full_name || userEmail || "Marketer";
  const initials = displayName
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="topbar sticky top-0 z-20 h-[69px] px-4 md:px-8 flex items-center justify-between transition-colors">
      {/* Left: Mobile Toggle & Context */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onMobileOpen}
          className="md:hidden min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-fill-tertiary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="hidden min-w-0 sm:flex items-center gap-2 text-sm">
          <span className="min-w-0 font-semibold text-foreground truncate max-w-[140px] sm:max-w-[200px]">
            {currentOrg.name}
          </span>
          {currentBrand && (
            <>
              <span className="text-muted-foreground/60">/</span>
              <span className="min-w-0 text-secondary truncate max-w-[120px] sm:max-w-[180px]">
                {currentBrand.name}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Right: Actions, Badges & Profile */}
      <div className="flex shrink-0 items-center gap-2.5 pl-3 sm:gap-4">
        <CreditsPill />

        {/* Notifications Bell */}
        <NotificationBell orgId={currentOrg.id} />

        {/* Theme Toggle */}
        <ThemeToggle />

        {/* User Capsule */}
        <div className="flex items-center gap-2.5 pl-2 border-l border-border/60">
          <div className="hidden lg:block text-right leading-tight">
            <div className="text-sm font-medium text-foreground truncate max-w-[160px]">
              {displayName}
            </div>
            <span className="text-[11px] capitalize" style={{ color: ROLE_COLOR[userRole] }}>
              {userRole}
            </span>
          </div>

          <div
            className="w-9 h-9 rounded-full text-white font-semibold text-sm flex items-center justify-center flex-shrink-0"
            style={{ background: "linear-gradient(135deg, var(--accent-blue), var(--accent-green))" }}
          >
            {initials}
          </div>

          {/* Logout */}
          <form action={logout}>
            <button
              type="submit"
              title="Sign Out"
              aria-label="Sign Out"
              className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
      <RouteProgress />
    </header>
  );
}
