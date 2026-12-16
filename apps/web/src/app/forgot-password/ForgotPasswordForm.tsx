"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Mail } from "lucide-react";
import { requestPasswordReset, type AuthActionResult } from "@/app/auth/actions";
import { TurnstileWidget } from "@/components/TurnstileWidget";

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} className="btn-primary w-full justify-center gap-2 !py-2.5 disabled:opacity-50 text-sm">
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-ctaText border-t-transparent rounded-full animate-spin" />
          Sending link...
        </span>
      ) : (
        <>
          Send reset link <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

export function ForgotPasswordForm({ linkFailed }: { linkFailed: boolean }) {
  const [email, setEmail] = useState("");
  const [state, formAction] = useActionState<AuthActionResult, FormData>(requestPasswordReset, {});

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tighter text-foreground">Forgot password</h1>
        <p className="text-muted-foreground text-sm mt-1.5">Enter your work email and we&apos;ll send you a link to reset your password.</p>
      </div>

      {linkFailed && !state.error && !state.success && (
        <div role="alert" className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>That reset link could not be used. It may have expired, or been opened in a different browser. Request a new one here, then open it in this browser.</span>
        </div>
      )}

      {state.error && (
        <div role="alert" className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{state.error}</span>
        </div>
      )}

      {state.success ? (
        <div className="space-y-6">
          <div role="status" className="panel !p-4 !bg-primary/10 text-primary text-sm flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-foreground">Check your email</div>
              <div className="text-xs text-muted-foreground mt-1 leading-relaxed">
                If an account exists for <span className="font-medium text-foreground">{email}</span>, a reset link is on its way. Open it in this browser.
              </div>
            </div>
          </div>
          <Link href="/login" className="btn-ghost w-full justify-center gap-2 !py-2.5 text-sm">
            <ArrowLeft className="w-4 h-4" />
            <span>Return to sign in</span>
          </Link>
        </div>
      ) : (
        <form action={formAction} className="space-y-4">
          <div>
            <label htmlFor="reset-email" className="label mb-1.5 block">
              Work Email
            </label>
            <div className="relative">
              <input
                id="reset-email"
                type="email"
                name="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder="name@company.com"
                className="input w-full !pl-10"
              />
              <Mail className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          <TurnstileWidget resetSignal={state} />

          <div className="pt-2">
            <SubmitButton disabled={!email} />
          </div>

          <div className="mt-6 text-center text-xs text-muted-foreground pt-4">
            Remember your password?{" "}
            <Link href="/login" className="text-primary hover:underline font-medium transition-colors">
              Sign in
            </Link>
          </div>
        </form>
      )}
    </div>
  );
}
