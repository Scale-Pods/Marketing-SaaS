"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { createOrganizationAction, type AuthActionResult } from "@/app/auth/actions";
import { Building2, AlertCircle, ArrowRight } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { ChoiceChips } from "@/components/ui/ChoiceChips";
import { ORG_KINDS, TEAM_SIZES, planAdvice } from "@growth-os/shared";

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button type="submit" disabled={pending} className="btn-primary !w-full !py-2.5 flex items-center justify-center gap-2 text-sm disabled:opacity-50">
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <Spinner />
          Creating workspace...
        </span>
      ) : (
        <>
          Create workspace <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

export function WorkspaceCreationCard({ userEmail, hasWorkspace }: { userEmail: string; hasWorkspace: boolean }) {
  const [name, setName] = useState("");
  const [size, setSize] = useState("");
  const [kind, setKind] = useState("");
  const advice = planAdvice(size);
  const [state, formAction] = useActionState<AuthActionResult, FormData>(createOrganizationAction, {});

  return (
    <div className="min-h-screen flex items-center justify-center p-4 ">
      <div className="card w-full max-w-lg p-8">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 panel !p-0 text-primary mb-4">
            <Building2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Create your workspace</h1>
          <p className="text-muted-foreground text-sm mt-1.5">
            Signed in as <strong>{userEmail}</strong>. A workspace is your company&apos;s private space for its brands, people and content.
          </p>
        </div>

        {state?.error && (
          <div role="alert" className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{state.error}</span>
          </div>
        )}

        <form action={formAction} className="space-y-5">
          <div>
            <label htmlFor="workspace-name" className="block text-xs font-medium text-muted-foreground mb-1.5">
              Company or team name
            </label>
            <input id="workspace-name" type="text" name="name" required maxLength={120} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Marketing" className="input w-full" />
          </div>
          <ChoiceChips legend="How many people will use it?" name="teamSize" options={TEAM_SIZES} value={size} onChange={setSize} />
          {advice && <p className="-mt-2 text-xs text-muted-foreground">{advice.text}</p>}
          <ChoiceChips legend="What best describes you?" name="kind" options={ORG_KINDS} value={kind} onChange={setKind} />
          <SubmitButton />
        </form>

        {hasWorkspace && (
          <p className="mt-4 text-center text-xs">
            <Link href="/dashboard" className="text-muted-foreground underline">
              Back to your dashboard
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
