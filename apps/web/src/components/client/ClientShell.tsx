"use client";

import Link from "next/link";
import { LogOut } from "lucide-react";
import { logout } from "@/app/auth/actions";
import { ToastProvider } from "@/components/ui/Toast";

export function ClientShell({ email, children }: { email: string; children: React.ReactNode }) {
  return (
    <ToastProvider>
      <div className="min-h-screen">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-8">
          <Link href="/client" className="text-sm font-semibold text-foreground">
            Your projects
          </Link>
          <div className="flex min-w-0 items-center gap-3">
            <span className="truncate text-xs text-muted-foreground">{email}</span>
            <form action={logout}>
              <button type="submit" className="btn-ghost inline-flex min-h-[36px] items-center gap-1.5 text-xs">
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-8">{children}</main>
      </div>
    </ToastProvider>
  );
}
