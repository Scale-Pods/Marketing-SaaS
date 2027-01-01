"use client";

import { useState } from "react";
import { Globe } from "lucide-react";
import { ESTIMATED_CREDITS, SOCIAL_PROFILE_LABELS, WEBSITE_WORDS, creditsText, type SocialProfilePlatform, type WebsiteDetails } from "@growth-os/shared";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { useWebsiteRead } from "./useWebsiteRead";

const PRICE = creditsText(ESTIMATED_CREDITS["brand.website"] ?? 1);

interface Offer {
  /** The form field it goes into. */
  field: string;
  label: string;
  value: string;
  now: string;
}

const offersFrom = (d: WebsiteDetails, now: (field: string) => string): Offer[] =>
  [
    ...WEBSITE_WORDS.map(({ key, label }) => ({ field: key as string, label: label as string, value: d[key] })),
    ...(Object.entries(d.social_urls) as [SocialProfilePlatform, string][]).map(([p, url]) => ({ field: `social_${p}`, label: `${SOCIAL_PROFILE_LABELS[p]} page`, value: url })),
    { field: "contact_email", label: "Email", value: d.contact_email },
    { field: "contact_phone", label: "Phone", value: d.contact_phone },
  ].flatMap(({ field, label, value }) => (value && value !== now(field).trim() ? [{ field, label, value, now: now(field).trim() }] : []));

/**
 * Reads the website and offers what it found, field by field. Empty fields are ticked; a field that already has an answer
 * is not, so nothing someone wrote is replaced unless they tick it. It fills in the form: saving is still their step.
 */
export function WebsiteFill({ brandId, now, onUse }: { brandId: string; now: (field: string) => string; onUse: (values: { field: string; value: string }[]) => void }) {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const web = useWebsiteRead(brandId, (d) => {
    // "acme.com" becomes the full address, which the form needs to be saved.
    onUse([{ field: "website_url", value: d.website }]);
    const list = offersFrom(d, now);
    setOffers(list.length ? list : null);
    setOn(new Set(list.filter((o) => !o.now).map((o) => o.field)));
    setNote(list.length ? null : "Your profile already says what we found on the website.");
  });

  return (
    <Card className="space-y-3 p-5">
      <div className="space-y-3">
        <div>
          <h3 className="text-base font-semibold text-foreground">Fill it in from your website</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">We read the address under Website URL and suggest answers. You choose which to use. It costs about {PRICE}.</p>
        </div>
        <button
          type="button"
          disabled={web.reading}
          onClick={() => {
            setNote(null);
            setOffers(null);
            void web.start(now("website_url"));
          }}
          className="btn-ghost min-h-[36px] text-xs !px-4 !py-2"
        >
          {web.reading ? <Spinner className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5 text-primary" />}
          {web.reading ? `${web.step}…` : "Read my website"}
        </button>
      </div>
      {(web.error || note) && (
        <p role="status" className={`text-xs ${web.error ? "text-destructive" : "text-muted-foreground"}`}>
          {web.error ?? note}
        </p>
      )}
      {offers && (
        <div className="space-y-2">
          <ul className="arrive space-y-2">
            {offers.map((o) => (
              <li key={o.field}>
                <label className="panel flex cursor-pointer items-start gap-3 !p-3">
                  <input
                    type="checkbox"
                    checked={on.has(o.field)}
                    onChange={() =>
                      setOn((s) => {
                        const next = new Set(s);
                        if (!next.delete(o.field)) next.add(o.field);
                        return next;
                      })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  />
                  <span className="min-w-0 text-xs">
                    <span className="block font-semibold text-foreground">{o.label}</span>
                    <span className="mt-0.5 block break-words text-foreground">{o.value}</span>
                    {o.now && <span className="mt-1 block break-words text-muted-foreground">Replaces: {o.now}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-ghost text-xs !px-4 !py-2" onClick={() => setOffers(null)}>
              Use none
            </button>
            <button
              type="button"
              className="btn-primary text-xs !px-4 !py-2"
              disabled={on.size === 0}
              onClick={() => {
                onUse(offers.filter((o) => on.has(o.field)));
                setOffers(null);
                setNote("Filled in below. Check it, then press “Save business profile”.");
              }}
            >
              Use the ticked answers
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
