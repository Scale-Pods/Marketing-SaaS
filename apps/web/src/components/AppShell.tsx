"use client";

import { useEffect, useState } from "react";
import { PermissionsProvider } from "./Permissions";
import { ToastProvider } from "./ui/Toast";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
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
    <div className="min-h-screen flex bg-background text-foreground transition-colors">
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

        <main className="flex-1 max-w-[1680px] w-full mx-auto p-4 md:p-8 space-y-8 relative overflow-x-hidden">
          <div className="absolute top-0 right-1/4 w-[500px] h-[300px] bg-primary/5 rounded-full blur-[140px] pointer-events-none -z-10" />
          <div className="absolute top-1/3 left-10 w-[350px] h-[250px] bg-secondary/5 rounded-full blur-[120px] pointer-events-none -z-10" />
          {children}
        </main>
      </div>
    </div>
    </ToastProvider>
    </PermissionsProvider>
  );
}
