import Link from "next/link";
import { Lock } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { logout } from "@/app/auth/actions";

export const dynamic = "force-dynamic";

/** Shown to a member whose only workspace is locked (suspended, or waiting to be deleted). Nothing else is revealed. */
export default function WorkspaceUnavailablePage() {
  return (
    <AuthLayout>
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tighter text-foreground">This workspace is not available</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            It has been paused, so only its owner can open it right now. Ask the owner what happened. If you think this is a mistake, contact us.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/legal/contact" className="btn-primary px-4 py-2.5">
            Contact us
          </Link>
          <form action={logout}>
            <button type="submit" className="px-4 py-2.5 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              Sign out
            </button>
          </form>
        </div>
      </div>
    </AuthLayout>
  );
}
