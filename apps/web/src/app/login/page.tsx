"use client";

import { Suspense } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { login, type AuthActionResult } from "@/app/auth/actions";
import { AlertCircle, ArrowRight, CheckCircle2 } from "lucide-react";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { GoogleButton } from "@/components/GoogleButton";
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
          Signing in...
        </span>
      ) : (
        <>
          Sign In <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

function LoginForm() {
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get("redirect") || "/dashboard";
  const callbackError = searchParams.get("error");
  const passwordReset = searchParams.get("reset") === "done";

  const [state, formAction] = useActionState<AuthActionResult, FormData>(login, {});

  return (
    <div className="w-full max-w-sm">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tighter text-foreground">Welcome back</h1>
        <p className="text-muted-foreground text-sm mt-1.5">
          Sign in to access your Growth OS workspace
        </p>
      </div>

      {passwordReset && !state?.error && (
        <div role="status" className="mb-6 panel !p-3 !bg-primary/10 text-primary text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>Password updated. Sign in with your new password.</span>
        </div>
      )}

      {/* Global Errors */}
      {callbackError && (
        <div className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>That sign-in did not finish, or the link has expired. Please sign in again.</span>
        </div>
      )}

      {state?.error && (
        <div className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{state.error}</span>
        </div>
      )}

      <GoogleButton next={redirectTo} />

      {/* Form */}
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="redirectTo" value={redirectTo} />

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
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-medium text-muted-foreground">
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-xs text-primary hover:underline font-medium transition-colors"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            name="password"
            required
            autoComplete="current-password"
            placeholder="••••••••••••"
            className="input w-full"
          />
        </div>

        <TurnstileWidget resetSignal={state} />

        <div className="pt-2">
          <SubmitButton />
        </div>
      </form>

      <div className="mt-4 text-center text-xs">
        <Link
          href={redirectTo === "/dashboard" ? "/login/code" : `/login/code?redirect=${encodeURIComponent(redirectTo)}`}
          className="font-medium text-primary transition-colors hover:underline"
        >
          Email me a code instead
        </Link>
      </div>

      {/* Footer */}
      <div className="mt-6 text-center text-xs text-muted-foreground">
        Don&apos;t have an account?{" "}
        <Link
          href={redirectTo === "/dashboard" ? "/signup" : `/signup?redirect=${encodeURIComponent(redirectTo)}`}
          className="text-primary hover:underline font-medium transition-colors"
        >
          Create an account
        </Link>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <AuthLayout>

      <Suspense
        fallback={
          <div className="w-full max-w-sm text-center text-muted-foreground text-sm">
            Loading...
          </div>
        }
      >
        <LoginForm />
      </Suspense>
    </AuthLayout>
  );
}
