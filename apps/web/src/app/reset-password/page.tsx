import Link from "next/link";
import { AlertCircle, ArrowRight } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { createClient } from "@/lib/supabase/server";
import { ResetPasswordForm } from "./ResetPasswordForm";

export const dynamic = "force-dynamic";

/** Reached from the emailed link, which /auth/callback has already turned into a session. */
export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: aal } = user ? await supabase.auth.mfa.getAuthenticatorAssuranceLevel() : { data: null };
  const needsCode = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";

  return (
    <AuthLayout>
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tighter text-foreground">Set new password</h1>
          <p className="text-muted-foreground text-sm mt-1.5">{user ? `For ${user.email}` : "Create a secure password for your Growth OS account."}</p>
        </div>

        {user ? (
          <ResetPasswordForm needsCode={needsCode} />
        ) : (
          <div className="space-y-6">
            <div role="alert" className="panel !p-4 !bg-destructive/10 text-destructive text-sm flex items-start gap-3">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <span>This page only works from a reset link, and yours has expired or was not opened in this browser.</span>
            </div>
            <Link href="/forgot-password" className="btn-primary w-full justify-center gap-2 !py-2.5 text-sm">
              <span>Request a new link</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        )}
      </div>
    </AuthLayout>
  );
}
