"use client";

import { Suspense, useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { signup, type AuthActionResult } from "@/app/auth/actions";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { GoogleButton } from "@/components/GoogleButton";
import { AlertCircle, CheckCircle2, ArrowRight } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Spinner } from "@/components/ui/Spinner";

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="btn-primary w-full justify-center gap-2 !py-2.5 disabled:opacity-50 text-sm"
    >
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <Spinner />
          Creating account...
        </span>
      ) : (
        <>
          Create Account <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupForm />
    </Suspense>
  );
}

function SignupForm() {
  const [state, formAction] = useActionState<AuthActionResult, FormData>(signup, {});
  // Set when someone came from an invitation link: they go back to it once the account exists.
  const redirectTo = useSearchParams().get("redirect") ?? "";

  return (
    <AuthLayout>

      <div className="w-full max-w-sm">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tighter text-foreground">Get started</h1>
          <p className="text-muted-foreground text-sm mt-1.5">
            Create your account to start managing your marketing Growth OS
          </p>
        </div>

        {/* Global Errors / Success */}
        {state?.error && (
          <div className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{state.error}</span>
          </div>
        )}

        {state?.success && (
          <div className="mb-6 panel !p-3 !bg-primary/10 text-primary text-sm flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{state.success}</span>
          </div>
        )}

        {/* Form */}
        {(redirectTo.startsWith("/invite/") || redirectTo.startsWith("/client/join/")) && (
          <p className="mb-6 panel !p-3 text-xs text-muted-foreground">
            Create your account with the email address your invitation was sent to. You will come back to the invitation.
          </p>
        )}
        <GoogleButton next={redirectTo || "/onboarding"} />

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="redirectTo" value={redirectTo} />
          <div>
            <label className="label mb-1.5 block">
              Full Name
            </label>
            <input
              type="text"
              name="fullName"
              required
              autoComplete="name"
              placeholder="Jane Doe"
              className="input w-full"
            />
          </div>

          <div>
            <label className="label mb-1.5 block">
              Work Email
            </label>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              placeholder="name@company.com"
              className="input w-full"
            />
          </div>

          <div>
            <label className="label mb-1.5 block">
              Password (min. 10 characters)
            </label>
            <PasswordInput
              name="password"
              required
              minLength={10}
              autoComplete="new-password"
              placeholder="••••••••••••"
              className="input w-full"
            />
            <p className="text-[11px] text-muted-foreground mt-1">
              Must be at least 10 characters for SaaS security compliance.
            </p>
          </div>

          <TurnstileWidget resetSignal={state} />

          <div className="pt-2">
            <SubmitButton />
          </div>
        </form>

        {/* covers both ways in: the form above and Google */}
        <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
          By creating an account you agree to our{" "}
          <Link href="/legal/terms" target="_blank" className="font-medium text-primary underline underline-offset-2">
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link href="/legal/privacy" target="_blank" className="font-medium text-primary underline underline-offset-2">
            Privacy Policy
          </Link>
          .
        </p>

        {/* Footer */}
        <div className="mt-6 text-center text-xs text-muted-foreground">
          Already have an account?{" "}
          <Link
            href={redirectTo ? `/login?redirect=${encodeURIComponent(redirectTo)}` : "/login"}
            className="text-primary hover:underline font-medium transition-colors"
          >
            Sign in
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}
