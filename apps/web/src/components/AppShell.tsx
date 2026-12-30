"use client";

import { useEffect, useState } from "react";
import { PermissionsProvider } from "./Permissions";
import { ToastProvider } from "./ui/Toast";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { WorkspaceStatusBanner } from "./WorkspaceStatusBanner";
import { LivingBackground } from "./motion/LivingBackground";
import { RefreshNudge } from "./loading/RefreshNudge";
import { PointerGlow } from "./motion/PointerGlow";
import { HelpAssistant } from "./help/HelpAssistant";
import type { Organization, Brand, Profile, OrgRole } from "@growth-os/db";

interface AppShellProps {
  currentOrg: Organization;
  organizations: { organization: Organization; role: OrgRole }[];
  currentBrand: Brand | null;
  brands: Brand[];
  profile: Profile | null;
  userEmail?: string;
  userRole: OrgRole;
  features: { feature: string; level: string }[];
  children: React.ReactNode;
}

export function AppShell({
  currentOrg,
  organizations,
  currentBrand,
  brands,
  profile,
  userEmail,
  userRole,
  features,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  return (
    <PermissionsProvider role={userRole} features={features}>
    <ToastProvider>
    <LivingBackground calm />
    <PointerGlow />
    <RefreshNudge />
    <div className="min-h-screen flex text-foreground transition-colors">
      {/* Sidebar */}
      <Sidebar
        currentOrg={currentOrg}
        organizations={organizations}
        currentBrand={currentBrand}
        brands={brands}
        userRole={userRole}
        features={features}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
      />

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          currentOrg={currentOrg}
          currentBrand={currentBrand}
          profile={profile}
          userEmail={userEmail}
          userRole={userRole}
          onMobileOpen={() => setMobileOpen(true)}
        />

        <main className="app-main flex-1 max-w-[1680px] w-full mx-auto p-4 pb-24 md:p-8 md:pb-24 space-y-8 relative overflow-x-clip">
          <WorkspaceStatusBanner org={currentOrg} role={userRole} />
          {children}
        </main>
      </div>
      <HelpAssistant key={`${currentOrg.id}:${profile?.id ?? userEmail}`} userKey={`${profile?.id ?? userEmail}:${currentOrg.id}`} workspaceName={currentOrg.name} />
    </div>
    </ToastProvider>
    </PermissionsProvider>
  );
}
