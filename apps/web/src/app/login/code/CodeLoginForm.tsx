"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, MailCheck } from "lucide-react";
import { requestLoginCode, verifyLoginCode, type AuthActionResult, type CodeRequestResult } from "@/app/auth/actions";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { Spinner } from "@/components/ui/Spinner";

function Submit({ label, busy }: { label: string; busy: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary w-full justify-center gap-2 !py-2.5 text-sm disabled:opacity-50">
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <Spinner />
          {busy}
        </span>
      ) : (
        <>
          {label} <ArrowRight className="h-4 w-4" />
        </>
      )}
    </button>
  );
}

function Problem({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <div role="alert" className="panel mb-6 flex items-center gap-2 !bg-destructive/10 !p-3 text-sm text-destructive">
      <AlertCircle className="h-4 w-4 flex-shrink-0" />
      <span>{text}</span>
    </div>
  );
}

/** A part of its own, so an old "wrong code" message is gone once a new code has been asked for. */
function EnterCode({ email, redirectTo, onRestart }: { email: string; redirectTo: string; onRestart(): void }) {
  const [checked, check] = useActionState<AuthActionResult, FormData>(verifyLoginCode, {});
  return (
    <>
      <Problem text={checked.error} />
      <div role="status" className="panel mb-4 flex items-start gap-2 !bg-primary/10 !p-3 text-sm text-primary">
        <MailCheck className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <span className="min-w-0 break-words">If there is an account for {email}, we have emailed it a code. It can take a minute.</span>
      </div>
      <form action={check} className="space-y-4">
        <input type="hidden" name="redirectTo" value={redirectTo} />
        <input type="hidden" name="email" value={email} />
        <div>
          <label htmlFor="code" className="label mb-1.5 block">
            Code from the email
          </label>
          <input id="code" name="code" required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={11} className="input w-full text-center text-lg tracking-[0.4em]" />
        </div>
        <Submit label="Sign In" busy="Signing in..." />
      </form>
      <button type="button" onClick={onRestart} className="mt-4 w-full text-center text-xs font-medium text-primary hover:underline">
        Send a new code or change the email
      </button>
    </>
  );
}

/** Two steps on one screen: ask for a code by email, then type it. */
export function CodeLoginForm() {
  const redirectTo = useSearchParams().get("redirect") || "/dashboard";
  // Set once a code has been asked for; cleared to start again with another address.
  const [askedFor, setAskedFor] = useState("");
  const [asked, ask] = useActionState<CodeRequestResult, FormData>(async (prev, form) => {
    const result = await requestLoginCode(prev, form);
    if (result.sentTo) setAskedFor(result.sentTo);
    return result;
  }, {});
  const passwordHref = redirectTo === "/dashboard" ? "/login" : `/login?redirect=${encodeURIComponent(redirectTo)}`;

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tighter text-foreground">Sign in with a code</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">We email you a code, so you do not need your password.</p>
      </div>

      {askedFor ? (
        <EnterCode email={askedFor} redirectTo={redirectTo} onRestart={() => setAskedFor("")} />
      ) : (
        <>
          <Problem text={asked.error} />
          <form action={ask} className="space-y-4">
            <div>
              <label htmlFor="email" className="label mb-1.5 block">
                Work Email
              </label>
              <input id="email" type="email" name="email" required autoComplete="email" defaultValue={asked.sentTo ?? ""} placeholder="name@company.com" className="input w-full" />
            </div>
            <TurnstileWidget resetSignal={asked} />
            <div className="pt-2">
              <Submit label="Email me a code" busy="Sending..." />
            </div>
          </form>
        </>
      )}

      <div className="mt-6 text-center text-xs text-muted-foreground">
        <Link href={passwordHref} className="font-medium text-primary transition-colors hover:underline">
          Use your password instead
        </Link>
      </div>
    </div>
  );
}
