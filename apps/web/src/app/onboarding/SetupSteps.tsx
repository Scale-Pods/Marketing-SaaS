"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Globe, Sparkles } from "lucide-react";
import { DEFAULT_AI_CHOICE, ESTIMATED_CREDITS, creditsText, type AiChoiceId, type AiOption, type SocialProfilePlatform, type WebsiteDetails } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { PodLoader } from "@/components/ui/PodLoader";
import { Stepper } from "@/components/ui/Stepper";
import { AiPicker, aiPriceText } from "@/components/ai/AiPicker";
import { FoundPages } from "@/components/business/FoundPages";
import { useWebsiteRead } from "@/components/business/useWebsiteRead";
import { startIntelligenceAction } from "@/app/research/actions";
import { finishSetup, saveSetupBusiness } from "./actions";

interface Props {
  workspaceName: string;
  brandId: string;
  /** Who can write the first report, and for how much. */
  ai: AiOption[];
  initial: { name: string; website: string; about: string; sells: string; buyers: string };
}

const STEPS = ["Website", "Details", "First report"];
const READ_PRICE = creditsText(ESTIMATED_CREDITS["brand.website"] ?? 1);

/** From a new workspace to its first report. Every step can be skipped, and everything here can be changed later. */
export function SetupSteps({ workspaceName, brandId, ai: firstAi, initial }: Props) {
  const router = useRouter();
  // Someone who comes back after saving goes on where they left.
  const [step, setStep] = useState(initial.about || initial.sells ? 2 : 0);
  const [form, setForm] = useState(initial);
  const [found, setFound] = useState<WebsiteDetails | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [ai, setAi] = useState(firstAi);
  const [choice, setChoice] = useState<AiChoiceId>(DEFAULT_AI_CHOICE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = ai.find((o) => o.id === choice) ?? ai[0];

  const web = useWebsiteRead(brandId, (d) => {
    setFound(d);
    setOff(new Set());
    // What the person typed stays; only empty answers are filled in.
    setForm((f) => ({ ...f, website: d.website, about: f.about || (d.description ?? ""), sells: f.sells || (d.products_services ?? ""), buyers: f.buyers || (d.target_audience ?? "") }));
    // Someone who did not wait is not pulled back.
    setStep((s) => (s === 0 ? 1 : s));
  });

  const field = (key: keyof Props["initial"]) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });
  const go = (to: number) => {
    setError(null);
    setStep(to);
  };

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const social = Object.fromEntries(Object.entries(found?.social_urls ?? {}).filter(([p]) => !off.has(p)));
    const res = await saveSetupBusiness({
      brandId,
      ...form,
      found: found ? { tagline: found.tagline ?? "", industry: found.industry ?? "", voice: found.brand_voice_summary ?? "", email: found.contact_email ?? "", phone: found.contact_phone ?? "", social } : undefined,
    });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setAi(res.data.ai);
    go(2);
  }

  /** Setting up is finished first: if starting the report fails, pressing again can never start a second one. */
  async function leave(withReport: boolean) {
    setBusy(true);
    setError(null);
    const done = await finishSetup();
    const res = done.ok && withReport ? await startIntelligenceAction({ brandId, ai: picked?.id }) : done;
    if (res.ok) return router.push(withReport ? "/intelligence" : "/dashboard");
    setBusy(false);
    setError(res.error.message);
  }

  const message = error ?? (step === 0 ? web.error : null);

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-lg space-y-5">
        <p className="text-center text-xs text-muted-foreground">{workspaceName}</p>
        <Stepper steps={STEPS} at={step} />

        {message && (
          <p role="alert" className="panel !p-3 !bg-destructive/10 text-sm text-destructive">
            {message}
          </p>
        )}

        {step === 0 && (
          <Card className="space-y-5 p-6 sm:p-8">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Start with your website</h1>
              <p className="mt-1 text-sm text-muted-foreground">We read it and fill in your business details for you. You check them before anything is saved.</p>
            </div>
            {web.reading ? (
              <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 py-6 text-center">
                <PodLoader className="h-12 w-12" />
                <p className="text-sm font-medium text-foreground">{web.step}…</p>
                <p className="text-xs text-muted-foreground">This takes about 15 seconds.</p>
                <button type="button" onClick={() => go(1)} className="text-xs text-muted-foreground underline">
                  Do not wait, fill it in myself
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setError(null);
                  void web.start(form.website);
                }}
                className="space-y-4"
              >
                <div>
                  <label htmlFor="setup-website" className="label mb-1.5 block">
                    Website address
                  </label>
                  <input id="setup-website" required maxLength={500} inputMode="url" autoComplete="url" placeholder="yourcompany.com" className="input w-full" {...field("website")} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <Button type="button" variant="ghost" onClick={() => go(1)}>
                    Fill it in myself
                  </Button>
                  <Button type="submit">
                    <Globe className="mr-1.5 h-4 w-4" /> Read my website ({READ_PRICE})
                  </Button>
                </div>
              </form>
            )}
          </Card>
        )}

        {step === 1 && (
          <Card className="space-y-5 p-6 sm:p-8">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">{found ? "Is this right?" : "Tell us about your business"}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {found ? "This is what your website says. Change anything that is wrong: the AI writes from it." : "The AI writes from this. A line or two is enough for now."}
              </p>
            </div>
            <form onSubmit={saveDetails} className="space-y-4">
              <div>
                <label htmlFor="setup-name" className="label mb-1.5 block">
                  Business name
                </label>
                <input id="setup-name" required maxLength={120} className="input w-full" {...field("name")} />
              </div>
              <div>
                <label htmlFor="setup-about" className="label mb-1.5 block">
                  What do you do?
                </label>
                <textarea id="setup-about" rows={found ? 4 : 2} maxLength={3000} placeholder="What the company does and who it helps" className="input w-full resize-y" {...field("about")} />
              </div>
              <div>
                <label htmlFor="setup-sells" className="label mb-1.5 block">
                  What do you sell?
                </label>
                <textarea id="setup-sells" rows={found ? 3 : 2} maxLength={3000} placeholder="Your products or services" className="input w-full resize-y" {...field("sells")} />
              </div>
              <div>
                <label htmlFor="setup-buyers" className="label mb-1.5 block">
                  Who buys it?
                </label>
                <textarea id="setup-buyers" rows={2} maxLength={3000} placeholder="The people you want to reach" className="input w-full resize-y" {...field("buyers")} />
              </div>
              {found && (
                <FoundPages
                  urls={found.social_urls}
                  off={off}
                  onToggle={(p: SocialProfilePlatform) =>
                    setOff((o) => {
                      const next = new Set(o);
                      if (!next.delete(p)) next.add(p);
                      return next;
                    })
                  }
                />
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Button type="button" variant="ghost" onClick={() => go(0)} disabled={busy}>
                  Back
                </Button>
                <Button type="submit" loading={busy}>
                  Save and continue
                </Button>
              </div>
            </form>
          </Card>
        )}

        {step === 2 && (
          <Card className="space-y-5 p-6 sm:p-8">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Get your first report</h1>
              <p className="mt-1 text-sm text-muted-foreground">How your business looks from outside: your website, social pages, audience and search. It also finds the topics your first plan starts from. It takes about 3 minutes.</p>
            </div>
            <AiPicker options={ai} value={picked?.id ?? choice} onChange={setChoice} disabled={busy} />
            {picked && <p className="text-xs text-muted-foreground">{aiPriceText(picked)}. Nothing is charged if it fails.</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="button" variant="ghost" onClick={() => leave(false)} disabled={busy}>
                Not now
              </Button>
              <Button type="button" onClick={() => leave(true)} loading={busy}>
                <Sparkles className="mr-1.5 h-4 w-4" /> Make my first report
              </Button>
            </div>
            <button type="button" onClick={() => go(1)} disabled={busy} className="text-xs text-muted-foreground underline">
              Back to your business details
            </button>
          </Card>
        )}
      </div>
    </main>
  );
}
