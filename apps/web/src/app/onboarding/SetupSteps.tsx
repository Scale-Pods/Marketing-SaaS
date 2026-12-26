"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { PlatformBadge } from "@/components/ui/PlatformBadge";
import { finishSetup, saveSetupBusiness } from "./actions";

interface Props {
  workspaceName: string;
  brandId: string;
  initial: { name: string; website: string; sells: string; buyers: string };
}

const PLATFORMS = ["instagram", "facebook", "linkedin", "youtube", "twitter"];

/** Two short steps after a workspace is made. Both can be skipped; everything here can be changed later. */
export function SetupSteps({ workspaceName, brandId, initial }: Props) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const field = (key: keyof Props["initial"]) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  async function saveBusiness(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await saveSetupBusiness({ brandId, ...form });
    setBusy(false);
    if (res.ok) setStep(2);
    else setError(res.error.message);
  }

  async function finishAndGo(href: string) {
    setBusy(true);
    setError(null);
    const res = await finishSetup();
    if (res.ok) router.push(href);
    else {
      setBusy(false);
      setError(res.error.message);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-lg space-y-4">
        <p className="text-center text-xs text-muted-foreground">
          {workspaceName} · Step {step} of 2
        </p>

        {error && (
          <p role="alert" className="panel !p-3 !bg-destructive/10 text-sm text-destructive">
            {error}
          </p>
        )}

        {step === 1 ? (
          <Card className="space-y-5 p-6 sm:p-8">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Tell us about your business</h1>
              <p className="mt-1 text-sm text-muted-foreground">The AI writes from this. A line or two is enough for now.</p>
            </div>
            <form onSubmit={saveBusiness} className="space-y-4">
              <div>
                <label htmlFor="setup-name" className="label mb-1.5 block">
                  Business name
                </label>
                <input id="setup-name" required maxLength={120} className="input w-full" {...field("name")} />
              </div>
              <div>
                <label htmlFor="setup-website" className="label mb-1.5 block">
                  Website (optional)
                </label>
                <input id="setup-website" maxLength={500} inputMode="url" placeholder="yourcompany.com" className="input w-full" {...field("website")} />
              </div>
              <div>
                <label htmlFor="setup-sells" className="label mb-1.5 block">
                  What do you sell?
                </label>
                <textarea id="setup-sells" rows={2} maxLength={3000} placeholder="Your products or services" className="input w-full resize-y" {...field("sells")} />
              </div>
              <div>
                <label htmlFor="setup-buyers" className="label mb-1.5 block">
                  Who buys it?
                </label>
                <textarea id="setup-buyers" rows={2} maxLength={3000} placeholder="The people you want to reach" className="input w-full resize-y" {...field("buyers")} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Button type="button" variant="ghost" onClick={() => setStep(2)} disabled={busy}>
                  Skip for now
                </Button>
                <Button type="submit" loading={busy}>
                  Save and continue
                </Button>
              </div>
            </form>
          </Card>
        ) : (
          <Card className="space-y-5 p-6 sm:p-8">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Connect a channel</h1>
              <p className="mt-1 text-sm text-muted-foreground">Connect an account you post from, so you can publish from here.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => (
                <PlatformBadge key={p} platform={p} size="md" />
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="button" variant="ghost" onClick={() => finishAndGo("/dashboard")} disabled={busy}>
                Skip for now
              </Button>
              <Button type="button" onClick={() => finishAndGo("/settings/channels")} loading={busy}>
                Connect a channel
              </Button>
            </div>
            <button type="button" onClick={() => setStep(1)} disabled={busy} className="text-xs text-muted-foreground underline">
              Back to your business details
            </button>
          </Card>
        )}
      </div>
    </main>
  );
}
