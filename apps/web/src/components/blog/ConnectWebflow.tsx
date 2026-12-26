"use client";

import { useState, useTransition } from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { WEBFLOW_PARTS, webflowMappingProblem, type WebflowField, type WebflowMapping } from "@growth-os/shared";
import { connectWebflowAction, webflowFieldsAction, webflowSiteAction } from "@/app/(app)/blog/site-actions";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

interface Brand {
  id: string;
  name: string;
}

export function BrandChoice({ brands, value, onChange }: { brands: Brand[]; value: string; onChange: (id: string) => void }) {
  if (brands.length < 2) return null;
  return (
    <label className="block space-y-1.5">
      <span className="label">Brand</span>
      <select className="input !text-sm" value={value} onChange={(e) => onChange(e.target.value)}>
        {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </label>
  );
}

/** Paste a key made in Webflow, choose where posts go, and check which field gets what. */
export function ConnectWebflow({ start, brands, onClose, onDone }: { start: { brandId: string }; brands: Brand[]; onClose: () => void; onDone: (name: string) => void }) {
  const [isPending, startTransition] = useTransition();
  const [brandId, setBrandId] = useState(start.brandId);
  const [key, setKey] = useState("");
  const [site, setSite] = useState<{ name: string; url: string; collections: Brand[] } | null>(null);
  const [collectionId, setCollectionId] = useState("");
  const [fields, setFields] = useState<WebflowField[] | null>(null);
  const [mapping, setMapping] = useState<WebflowMapping>({});
  const [error, setError] = useState<string | null>(null);

  async function choose(id: string) {
    setCollectionId(id);
    setFields(null);
    setError(null);
    if (!id) return;
    const res = await webflowFieldsAction({ key, collectionId: id });
    if (!res.ok) return setError(res.error.message);
    setFields(res.data.fields);
    setMapping(res.data.mapping);
  }
  const open = () =>
    startTransition(async () => {
      setError(null);
      const res = await webflowSiteAction({ key });
      if (!res.ok) return setError(res.error.message);
      setSite(res.data);
      await choose(res.data.suggested ?? "");
    });
  const connect = () =>
    startTransition(async () => {
      setError(null);
      const res = await connectWebflowAction({ brandId, key, collectionId, fields: mapping });
      if (res.ok) onDone(res.data.name);
      else setError(res.error.message);
    });

  const problem = fields && webflowMappingProblem(fields, mapping);
  const button = "min-h-[40px] text-xs";
  return (
    <Modal open onClose={() => !isPending && onClose()} title="Connect Webflow" size="lg">
      <form
        className="space-y-4"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (site) connect();
          else open();
        }}
      >
        {!site ? (
          <>
            <BrandChoice brands={brands} value={brandId} onChange={setBrandId} />
            <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
              <li>In Webflow, open the <strong className="text-foreground">settings of your site</strong> and choose <strong className="text-foreground">Apps &amp; integrations</strong>.</li>
              <li>At the bottom, under API access, choose <strong className="text-foreground">Generate API token</strong>. Name it Growth OS.</li>
              <li>Set <strong className="text-foreground">CMS</strong> and <strong className="text-foreground">Assets</strong> to “Read and write” and <strong className="text-foreground">Sites</strong> to “Read-only”. Leave the rest on “No access”.</li>
              <li>Copy the token and paste it here.</li>
            </ol>
            <a href="https://webflow.com/dashboard" target="_blank" rel="noopener noreferrer" className={`btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3.5 ${button}`}>
              <ExternalLink className="h-4 w-4" />Open Webflow
            </a>
            <label className="block space-y-1.5">
              <span className="label">API token from Webflow</span>
              <input className="input !text-sm" name="webflow-token" type="password" autoComplete="new-password" maxLength={300} value={key} onChange={(e) => setKey(e.target.value)} />
            </label>
            <p className="text-xs text-muted-foreground">The token opens only this one site. We keep it encrypted, and you can delete it in Webflow at any time.</p>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 text-sm text-foreground"><CheckCircle2 className="h-4 w-4 shrink-0 text-primary" /><span>Found <strong>{site.name}</strong> at {site.url.replace("https://", "")}</span></p>
            <label className="block space-y-1.5">
              <span className="label">Where do blog posts go?</span>
              <select className="input !text-sm" value={collectionId} disabled={isPending} onChange={(e) => { const id = e.target.value; startTransition(() => choose(id)); }}>
                <option value="">Choose a collection</option>
                {site.collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {collectionId && !fields && !error && <p className="text-sm text-muted-foreground">Reading its fields…</p>}
            {fields && (
              <fieldset className="space-y-2">
                <legend className="label">What goes into which field?</legend>
                <p className="text-xs text-muted-foreground">We matched them by name. Title and web address are filled by themselves.</p>
                {WEBFLOW_PARTS.map((part) => {
                  const fitting = fields.filter((f) => (part.types as readonly string[]).includes(f.type));
                  if (fitting.length === 0 && part.id !== "body") return null;
                  return (
                    <label key={part.id} className="grid items-center gap-1 sm:grid-cols-[1fr_1.4fr] sm:gap-3">
                      <span className="text-sm text-foreground">{part.name}</span>
                      <select className="input !text-sm" value={mapping[part.id] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [part.id]: e.target.value || undefined }))}>
                        <option value="">{part.id === "body" ? "Choose a field" : "Leave out"}</option>
                        {fitting.map((f) => <option key={f.slug} value={f.slug}>{f.name}{f.required ? " (required)" : ""}</option>)}
                      </select>
                    </label>
                  );
                })}
                {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
              </fieldset>
            )}
          </>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-between gap-2">
          <Button type="button" variant="ghost" disabled={isPending} onClick={() => { if (!site) return onClose(); setSite(null); setFields(null); setError(null); }} className={button}>{site ? "Back" : "Cancel"}</Button>
          <Button type="submit" loading={isPending} disabled={site ? !fields || Boolean(problem) : !key.trim()} className={button}>{site ? "Connect" : "Next"}</Button>
        </div>
      </form>
    </Modal>
  );
}
