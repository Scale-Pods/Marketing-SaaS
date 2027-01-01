"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { clsx } from "clsx";
import { AlertCircle, ArrowRight, Check, ChevronDown, ExternalLink, FileText, Globe, Pencil, Plus, Save, Trash2, UploadCloud, X } from "lucide-react";
import { profileStrength } from "@growth-os/shared";
import { ProfileStrength } from "@/components/business/ProfileStrength";
import { WebsiteFill } from "@/components/business/WebsiteFill";
import { Spinner } from "@/components/ui/Spinner";
import { Card } from "@/components/ui/Card";
import { mediaUrl, uploadBrandFile } from "@/lib/client/upload";
import { deleteBrandAssetAction, deleteCompetitorAction, saveBusinessProfileAction, saveCompetitorAction } from "./actions";
import type { BrandProfile, Competitor } from "@growth-os/db";

/** A file kept on the business profile (guidelines, brochures, reference images). */
export interface BrandAssetItem {
  id: string;
  path: string;
  name: string | null;
  contentType: string;
  size: number;
}

const PLATFORMS: { key: string; label: string }[] = [
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "youtube", label: "YouTube" },
  { key: "twitter", label: "X (Twitter)" },
];

const COMPETITOR_SOCIALS: { key: string; label: string }[] = [
  { key: "instagram", label: "Instagram URL" },
  { key: "facebook", label: "Facebook URL" },
  { key: "linkedin", label: "LinkedIn URL" },
  { key: "youtube", label: "YouTube URL" },
];

interface ProfileTabProps {
  brandId: string;
  brandName: string;
  profile: BrandProfile | null;
  competitors: Competitor[];
  assets: BrandAssetItem[];
  hasLogo: boolean;
  /** The logo is on another tab. */
  onOpenLogo: () => void;
  onSaved: (saved: { name: string; profile: BrandProfile }) => void;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-4">
      <div>
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </Card>
  );
}

/**
 * A part of the form that stays folded until it is wanted. Its fields are saved either way. A field inside that is not
 * right opens it, because a browser cannot point at something that is folded away.
 */
function Part({ id, title, hint, filled, children }: { id: string; title: string; hint: string; filled: string; children: React.ReactNode }) {
  return (
    <details
      id={id}
      className="group/part"
      onInvalidCapture={(e) => {
        e.currentTarget.open = true;
      }}
    >
      <summary className="card flex cursor-pointer list-none items-center justify-between gap-3 !p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-base font-semibold text-foreground">{title}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {filled}
          <ChevronDown aria-hidden className="h-4 w-4 transition-transform duration-200 group-open/part:rotate-180 motion-reduce:transition-none" />
        </span>
      </summary>
      <div className="mt-4 space-y-5">{children}</div>
    </details>
  );
}

/** Which part of the form holds each answer that counts for the profile's strength. */
const WHERE: Record<string, { part?: string; field?: string }> = {
  brand_voice_summary: { part: "profile-brand", field: "brand_voice_summary" },
  social_urls: { part: "profile-brand", field: "social_instagram" },
  competitors: { part: "profile-competitors" },
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label mb-1.5 block">{label}</label>
      {children}
    </div>
  );
}

/** A list of short tags: type and press Enter (or a comma). Posts as one comma-separated value. */
function TagsEditor({ name, initial, placeholder }: { name: string; initial: string[]; placeholder: string }) {
  const [tags, setTags] = useState(initial);
  const [draft, setDraft] = useState("");
  const commit = () => {
    const v = draft.trim().replace(/,/g, "");
    if (v && !tags.includes(v)) setTags([...tags, v]);
    setDraft("");
  };
  return (
    <div>
      <input type="hidden" name={name} value={tags.join(",")} />
      {tags.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <span key={t} className="badge inline-flex items-center gap-1 !normal-case">
              {t}
              <button type="button" aria-label={`Remove ${t}`} onClick={() => setTags(tags.filter((x) => x !== t))} className="hover:text-destructive">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="input text-xs"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          }
        }}
        onBlur={commit}
      />
    </div>
  );
}

/** One competitor: name, website and social links. Saves straight away, not with the big Save button. */
function CompetitorForm({
  brandId,
  initial,
  onSaved,
  onCancel,
}: {
  brandId: string;
  initial?: Competitor;
  onSaved: (c: Competitor) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [website, setWebsite] = useState(initial?.website_url ?? "");
  const [socials, setSocials] = useState<Record<string, string>>(initial?.social_handles ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const res = await saveCompetitorAction(brandId, initial?.id ?? null, name, website, initial?.notes ?? null, socials);
    setBusy(false);
    if (res.error || !res.data) return setError(res.error ?? "Could not save the competitor.");
    onSaved(res.data);
  }

  return (
    <div
      className="panel space-y-3 !p-4"
      onKeyDown={(e) => {
        // Enter here saves nothing and must not submit the whole profile form around it.
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Competitor name">
          <input className="input text-xs" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Agency" autoFocus />
        </Field>
        <Field label="Official website">
          <input className="input text-xs" type="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {COMPETITOR_SOCIALS.map(({ key, label }) => (
          <Field key={key} label={label}>
            <input className="input text-xs" value={socials[key] ?? ""} onChange={(e) => setSocials((s) => ({ ...s, [key]: e.target.value }))} placeholder="https://" />
          </Field>
        ))}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost text-xs !px-3.5 !py-2" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn-primary text-xs !px-3.5 !py-2" disabled={busy || name.trim().length < 2} onClick={() => void save()}>
          {busy ? "Saving…" : "Save competitor"}
        </button>
      </div>
    </div>
  );
}

function CompetitorsSection({ brandId, initial, onCount }: { brandId: string; initial: Competitor[]; onCount: (n: number) => void }) {
  const [items, setItems] = useState(initial);
  useEffect(() => onCount(items.length), [items.length, onCount]);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    setError(null);
    const res = await deleteCompetitorAction(brandId, id);
    if (res.error) return setError(res.error);
    setItems((l) => l.filter((c) => c.id !== id));
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-foreground">Competitors</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Who you compete with. Trend and strategy runs use this list.</p>
        </div>
        {!adding && (
          <button type="button" className="btn-ghost text-xs !px-3.5 !py-2" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5 text-primary" />
            Add competitor
          </button>
        )}
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      <div className="space-y-2">
        {items.map((c) =>
          editingId === c.id ? (
            <CompetitorForm
              key={c.id}
              brandId={brandId}
              initial={c}
              onCancel={() => setEditingId(null)}
              onSaved={(u) => {
                setItems((l) => l.map((x) => (x.id === u.id ? u : x)));
                setEditingId(null);
              }}
            />
          ) : (
            <div key={c.id} className="panel flex items-center justify-between gap-3 !p-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-foreground">{c.name}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {c.website_url && (
                    <a href={c.website_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-primary">
                      <Globe className="h-3 w-3" />
                      {c.website_url.replace(/^https?:\/\//, "")}
                    </a>
                  )}
                  {Object.entries(c.social_handles ?? {}).map(([k, v]) =>
                    v ? (
                      <a key={k} href={v} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 capitalize hover:text-primary">
                        <ExternalLink className="h-3 w-3" />
                        {k}
                      </a>
                    ) : null,
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" title="Edit" aria-label={`Edit ${c.name}`} onClick={() => setEditingId(c.id)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-fill-tertiary hover:text-primary">
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button type="button" title="Remove" aria-label={`Remove ${c.name}`} onClick={() => void remove(c.id)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ),
        )}
        {adding && (
          <CompetitorForm
            brandId={brandId}
            onCancel={() => setAdding(false)}
            onSaved={(c) => {
              setItems((l) => [...l, c]);
              setAdding(false);
            }}
          />
        )}
        {!adding && items.length === 0 && <p className="text-sm text-muted-foreground">No competitors added yet.</p>}
      </div>
    </Card>
  );
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function AssetsSection({ brandId, initial }: { brandId: string; initial: BrandAssetItem[] }) {
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const up = await uploadBrandFile("brand-asset", file, brandId);
      setItems((l) => [{ id: up.assetId, path: up.key, name: file.name, contentType: file.type, size: file.size }, ...l]);
      setMessage({ ok: true, text: "File uploaded." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Upload failed." });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(id: string) {
    setMessage(null);
    const res = await deleteBrandAssetAction(brandId, id);
    if (res.error) return setMessage({ ok: false, text: res.error });
    setItems((l) => l.filter((a) => a.id !== id));
  }

  return (
    <Card className="space-y-4">
      <div>
        <h3 className="text-base font-semibold text-foreground">Asset uploads</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">Brand guidelines, product shots, brochures. Images and PDFs, up to 20 MB each.</p>
      </div>
      <button type="button" className="btn-ghost w-fit text-xs !px-3.5 !py-2" disabled={busy} onClick={() => fileRef.current?.click()}>
        {busy ? <Spinner className="h-3.5 w-3.5" /> : <UploadCloud className="h-3.5 w-3.5 text-primary" />}
        {busy ? "Uploading…" : "Upload asset"}
      </button>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
      {message && (
        <p role="status" className={clsx("text-xs", message.ok ? "text-primary" : "text-destructive")}>
          {message.text}
        </p>
      )}
      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {items.map((a) => {
            const url = mediaUrl(a.path);
            const isImage = a.contentType.startsWith("image/");
            return (
              <div key={a.id} className="panel group relative !p-2">
                {isImage && url ? (
                  <img src={url} alt={a.name ?? "Brand asset"} className="h-20 w-full rounded object-cover" />
                ) : (
                  <div className="flex h-20 w-full items-center justify-center rounded bg-fill-tertiary text-muted-foreground">
                    <FileText className="h-6 w-6" />
                  </div>
                )}
                <div className="mt-1.5 truncate text-[11px] font-medium text-foreground" title={a.name ?? undefined}>
                  {a.name ?? "Untitled file"}
                </div>
                <div className="text-[10px] text-muted-foreground">{formatSize(a.size)}</div>
                <button
                  type="button"
                  aria-label={`Remove ${a.name ?? "file"}`}
                  onClick={() => void remove(a.id)}
                  className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function ProfileTab({ brandId, brandName, profile, competitors, assets, hasLogo, onOpenLogo, onSaved }: ProfileTabProps) {
  const [saving, startSaving] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();
  const [platforms, setPlatforms] = useState<string[]>(profile?.target_platforms ?? ["linkedin", "instagram"]);

  const form = useRef<HTMLFormElement>(null);
  const [rivals, setRivals] = useState(competitors.length);
  const fieldNow = (name: string) => {
    const el = form.current?.elements.namedItem(name);
    return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : "";
  };
  function fillIn(values: { field: string; value: string }[]) {
    setMessage(null);
    for (const { field, value } of values) {
      const el = form.current?.elements.namedItem(field);
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
      el.value = value;
      const part = el.closest("details");
      if (part) part.open = true;
    }
  }
  /** Opens the part an answer belongs to and puts the cursor in it. */
  function openPart(id: string) {
    if (id === "logo") return onOpenLogo();
    const { part, field = part ? undefined : id } = WHERE[id] ?? {};
    const details = part ? document.getElementById(part) : null;
    if (details instanceof HTMLDetailsElement) details.open = true;
    const el = field ? form.current?.elements.namedItem(field) : null;
    if (el instanceof HTMLElement) el.focus();
    (el instanceof HTMLElement ? el : details)?.scrollIntoView({ block: "center" });
  }

  const togglePlatform = (key: string) => setPlatforms((p) => (p.includes(key) ? p.filter((x) => x !== key) : [...p, key]));

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    const fd = new FormData(e.currentTarget);
    startSaving(async () => {
      const res = await saveBusinessProfileAction(brandId, fd);
      if (res.error || !res.data) return setMessage({ ok: false, text: res.error ?? "Could not save." });
      setMessage({ ok: true, text: "Business profile saved." });
      onSaved({ name: String(fd.get("business_name") ?? brandName), profile: res.data });
      router.refresh(); // the journey bar above moves on
    });
  }

  const p = profile;
  const filled = (...values: unknown[]) => `${values.filter((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v))).length} of ${values.length} filled in`;
  const strength = profileStrength({ ...p, competitors: rivals, hasLogo });

  return (
    <form ref={form} onSubmit={onSubmit} className="space-y-5">
      <ProfileStrength strength={strength} onOpen={openPart} />
      <WebsiteFill brandId={brandId} now={fieldNow} onUse={fillIn} />

      <Section title="The basics" hint="These answers matter most. Everything below them is optional.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name">
            <input name="business_name" required defaultValue={brandName} className="input text-xs" />
          </Field>
          <Field label="Tagline">
            <input name="tagline" defaultValue={p?.tagline ?? ""} placeholder="One line on what you do" className="input text-xs" />
          </Field>
          <Field label="Industry">
            <input name="industry" defaultValue={p?.industry ?? ""} placeholder="e.g. AI SaaS, Logistics, Healthcare" className="input text-xs" />
          </Field>
          <Field label="Website URL">
            <input name="website_url" type="url" defaultValue={p?.website_url ?? ""} placeholder="https://" className="input text-xs" />
          </Field>
        </div>
        <Field label="What you do">
          <textarea name="description" rows={4} defaultValue={p?.description ?? ""} placeholder="What the company does, who it helps and the problem it solves." className="input resize-y text-xs" />
        </Field>
        <Field label="Products and services">
          <textarea name="products_services" rows={3} defaultValue={p?.products_services ?? ""} placeholder="Flagship offerings, tiers or pricing models." className="input resize-y text-xs" />
        </Field>
        <Field label="Target audience">
          <textarea name="target_audience" rows={3} defaultValue={p?.target_audience ?? ""} placeholder="Who you want to reach: roles, company sizes, industries." className="input resize-y text-xs" />
        </Field>
        <Field label="Business goals">
          <textarea name="goals" rows={3} defaultValue={p?.goals ?? ""} placeholder="What marketing should achieve, for example qualified leads per month." className="input resize-y text-xs" />
        </Field>
      </Section>

      <Part id="profile-brand" title="Brand and social pages" hint="Voice, guidelines, where you publish and your public pages." filled={filled(p?.brand_guidelines, p?.brand_voice_summary, p?.target_platforms, Object.keys(p?.social_urls ?? {}))}>
      <Section title="Brand" hint="Short notes the AI follows in everything it writes. Tone words and banned phrases are on the Voice & Tone tab.">
        <Field label="Brand guidelines">
          <textarea name="brand_guidelines" rows={3} defaultValue={p?.brand_guidelines ?? ""} placeholder="Look and feel, do's and don'ts." className="input resize-y text-xs" />
        </Field>
        <Field label="Brand voice">
          <textarea name="brand_voice_summary" rows={2} defaultValue={p?.brand_voice_summary ?? ""} placeholder="The voice in one line, e.g. precise, friendly, no hype." className="input resize-y text-xs" />
        </Field>
      </Section>

      <Section title="Target platforms" hint="Where this business publishes. Connect the accounts under Settings → Channels.">
        <div className="flex flex-wrap gap-2">
          {platforms.map((k) => (
            <input key={k} type="hidden" name="target_platforms" value={k} />
          ))}
          {PLATFORMS.map(({ key, label }) => {
            const active = platforms.includes(key);
            return (
              <button
                type="button"
                key={key}
                aria-pressed={active}
                onClick={() => togglePlatform(key)}
                className={clsx(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                  active ? "bg-primary/15 text-primary" : "bg-fill-tertiary text-muted-foreground hover:text-foreground",
                )}
              >
                {active && <Check className="h-3 w-3" />}
                {label}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Social URLs" hint="Links to your public pages. To publish, connect the accounts under Settings → Channels.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Instagram URL">
            <input name="social_instagram" defaultValue={p?.social_urls?.instagram ?? ""} placeholder="https://" className="input text-xs" />
          </Field>
          <Field label="Facebook URL">
            <input name="social_facebook" defaultValue={p?.social_urls?.facebook ?? ""} placeholder="https://" className="input text-xs" />
          </Field>
          <Field label="LinkedIn URL">
            <input name="social_linkedin" defaultValue={p?.social_urls?.linkedin ?? ""} placeholder="https://" className="input text-xs" />
          </Field>
          <Field label="YouTube URL">
            <input name="social_youtube" defaultValue={p?.social_urls?.youtube ?? ""} placeholder="https://" className="input text-xs" />
          </Field>
          <Field label="X (Twitter) URL">
            <input name="social_twitter" defaultValue={p?.social_urls?.twitter ?? ""} placeholder="https://" className="input text-xs" />
          </Field>
        </div>
      </Section>
      </Part>

      <Part id="profile-competitors" title="Competitors" hint="Who you compete with. Reports and plans use this list." filled={rivals === 1 ? "1 added" : `${rivals} added`}>
      {/* Competitors save on their own, straight away. They have no field names, so the big Save below skips them. */}
      <CompetitorsSection brandId={brandId} initial={competitors} onCount={setRivals} />
      </Part>

      <Part id="profile-more" title="Contact, files and notes" hint="Contact details, service areas, brand files and anything else the AI should know." filled={filled(p?.contact_phone, p?.contact_email, p?.contact_address, p?.operating_hours, p?.service_areas, assets, p?.additional_notes)}>
      <Section title="Contact & location">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone">
            <input name="contact_phone" type="tel" defaultValue={p?.contact_phone ?? ""} className="input text-xs" />
          </Field>
          <Field label="Email">
            <input name="contact_email" type="email" defaultValue={p?.contact_email ?? ""} className="input text-xs" />
          </Field>
          <Field label="Address">
            <input name="contact_address" defaultValue={p?.contact_address ?? ""} className="input text-xs" />
          </Field>
          <Field label="Operating hours">
            <input name="operating_hours" defaultValue={p?.operating_hours ?? ""} placeholder="Mon–Fri, 9am–6pm IST" className="input text-xs" />
          </Field>
        </div>
        <Field label="Service areas">
          <TagsEditor name="service_areas" initial={p?.service_areas ?? []} placeholder="Add a region, press Enter…" />
        </Field>
      </Section>

      {/* Files upload on their own, straight away. */}
      <AssetsSection brandId={brandId} initial={assets} />

      <Section title="Additional notes">
        <textarea name="additional_notes" rows={3} defaultValue={p?.additional_notes ?? ""} className="input resize-y text-xs" aria-label="Additional notes" />
      </Section>
      </Part>

      {/* Stays in view, so nobody has to scroll a long form to save it. */}
      <div className="card sticky bottom-4 z-30 ml-auto flex w-fit max-w-full flex-wrap items-center justify-end gap-3 !px-4 !py-3 max-sm:mr-16 sm:mr-20">
        {message && (
          <p role="status" className={clsx("flex items-center gap-1.5 text-xs", message.ok ? "text-primary" : "text-destructive")}>
            {message.ok ? <Check className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
            {message.text}
          </p>
        )}
        {message?.ok && (
          <Link href="/intelligence" className="btn-ghost inline-flex items-center gap-1.5 text-xs !px-4 !py-2.5">
            Next: Intelligence <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
        <button type="submit" disabled={saving} className="btn-primary text-xs !px-5 !py-2.5">
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving…" : "Save business profile"}
        </button>
      </div>
    </form>
  );
}
