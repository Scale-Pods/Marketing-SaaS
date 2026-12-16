"use client";

import { useState } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { createOrganizationAction, type AuthActionResult } from "@/app/auth/actions";
import { Building2, AlertCircle, ArrowRight } from "lucide-react";

// The app's own address, from the environment, shown in front of the workspace slug.
const APP_HOST = (process.env.NEXT_PUBLIC_APP_URL ?? "https://marketing.scalepods.tech").replace(/^https?:\/\//, "").replace(/\/$/, "");

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full flex items-center justify-center gap-2 py-2.5 px-4 btn-primary !w-full !py-2.5 disabled:opacity-50 text-sm"
    >
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-background border-t-transparent rounded-full animate-spin"></span>
          Creating workspace...
        </span>
      ) : (
        <>
          Create Workspace & Continue <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

export function WorkspaceCreationCard({ userEmail }: { userEmail: string }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [manualSlug, setManualSlug] = useState(false);

  const [state, formAction] = useActionState<AuthActionResult, FormData>(
    createOrganizationAction,
    {}
  );

  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setName(val);
    if (!manualSlug) {
      const generated = val
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      setSlug(generated);
    }
  };

  const handleSlugChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setManualSlug(true);
    setSlug(
      e.target.value
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "")
    );
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 ">
      <div className="card w-full max-w-lg p-8">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 panel !p-0 text-primary mb-4">
            <Building2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Create your workspace
          </h1>
          <p className="text-muted-foreground text-sm mt-1.5">
            Signed in as <strong>{userEmail}</strong>. Each workspace acts as an isolated tenant with its own brands, permissions, and team.
          </p>
        </div>

        {state?.error && (
          <div className="mb-6 panel !p-3 !bg-destructive/10 text-destructive text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{state.error}</span>
          </div>
        )}

        <form action={formAction} className="space-y-5">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              Workspace / Organization Name
            </label>
            <input
              type="text"
              name="name"
              required
              value={name}
              onChange={handleNameChange}
              placeholder="e.g. Acme Marketing"
              className="input w-full"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              Workspace Slug (URL-friendly identifier)
            </label>
            <div className="flex items-center">
              <span className="panel !px-3.5 !py-2.5 !rounded-r-none text-muted-foreground text-sm font-mono select-none">
                {APP_HOST}/
              </span>
              <input
                type="text"
                name="slug"
                required
                value={slug}
                onChange={handleSlugChange}
                placeholder="acme-marketing"
                className="input w-full !rounded-l-none font-mono"
              />
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">
              Unique identifier used for tenant isolation and subdomains.
            </p>
          </div>

          <div className="pt-3">
            <SubmitButton />
          </div>
        </form>
      </div>
    </div>
  );
}
