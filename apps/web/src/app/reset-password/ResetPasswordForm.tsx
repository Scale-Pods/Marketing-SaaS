"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { AlertCircle, ArrowRight, Check, X } from "lucide-react";
import { MIN_PASSWORD_LENGTH } from "@growth-os/shared";
import { updatePassword, type AuthActionResult } from "@/app/auth/actions";
import { PasswordInput } from "@/components/ui/PasswordInput";

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} className="btn-primary w-full justify-center gap-2 !py-2.5 disabled:opacity-50 text-sm">
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-ctaText border-t-transparent rounded-full animate-spin" />
          Updating password...
        </span>
      ) : (
        <>
          Update password <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

export function ResetPasswordForm({ needsCode }: { needsCode: boolean }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [state, formAction] = useActionState<AuthActionResult, FormData>(updatePassword, {});

  const longEnough = password.length >= MIN_PASSWORD_LENGTH;
  const matches = password.length > 0 && password === confirm;

  const hint = (ok: boolean, text: string) => (
    <div className="flex items-center gap-2 text-[11px]">
      {ok ? <Check className="w-3.5 h-3.5 text-primary" /> : <X className="w-3.5 h-3.5 text-muted-foreground" />}
      <span className={ok ? "text-foreground" : "text-muted-foreground"}>{text}</span>
    </div>
  );

  return (
    <form action={formAction} className="space-y-4">
      {state.error && (
        <div role="alert" className="panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{state.error}</span>
        </div>
      )}

      <div>
        <label htmlFor="new-password" className="label mb-1.5 block">
          New Password
        </label>
        <PasswordInput id="new-password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" placeholder="••••••••••••" className="input w-full" />
      </div>

      <div>
        <label htmlFor="confirm-password" className="label mb-1.5 block">
          Confirm New Password
        </label>
        <PasswordInput id="confirm-password" name="confirmPassword" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="new-password" placeholder="••••••••••••" className="input w-full" />
      </div>

      <div className="panel !p-3 space-y-1.5">
        {hint(longEnough, `At least ${MIN_PASSWORD_LENGTH} characters`)}
        {hint(matches, "Both passwords match")}
      </div>

      {needsCode && (
        <div>
          <label htmlFor="authenticator-code" className="label mb-1.5 block">
            6-digit code from your authenticator app
          </label>
          <input id="authenticator-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required placeholder="123456" className="input w-full font-mono" />
        </div>
      )}

      <div className="pt-2">
        <SubmitButton disabled={!longEnough || !matches || (needsCode && code.length !== 6)} />
      </div>
    </form>
  );
}
