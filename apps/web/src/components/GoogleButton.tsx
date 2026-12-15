"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { safeRedirect } from "@/lib/safe-redirect";

/** "Continue with Google". Shown only when NEXT_PUBLIC_GOOGLE_AUTH=true (provider enabled in Supabase Auth). */
export function GoogleButton({ next }: { next?: string }) {
  const [error, setError] = useState<string | null>(null);
  if (process.env.NEXT_PUBLIC_GOOGLE_AUTH !== "true") return null;

  async function signIn() {
    setError(null);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeRedirect(next))}`,
      },
    });
    if (error) setError(error.message);
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={signIn}
        className="btn-ghost w-full justify-center gap-2.5 !py-2.5 text-sm"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
          <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.9z" />
          <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.5 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z" />
          <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.8V6.5H1.4a12 12 0 0 0 0 11z" />
          <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.5l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
        </svg>
        Continue with Google
      </button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
        <span className="h-px flex-1 bg-fill-secondary" />
        or
        <span className="h-px flex-1 bg-fill-secondary" />
      </div>
    </div>
  );
}
