"use client";

import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Spinner } from "@/components/ui/Spinner";
import { uploadBrandFile, type BrandUploadKind } from "@/lib/client/upload";
import { setBrandImageAction } from "./actions";

interface BusinessHeaderProps {
  brandId: string;
  name: string;
  tagline: string | null;
  industry: string | null;
  regionCount: number;
  platformCount: number;
  status: string;
  logoUrl: string | null;
  coverUrl: string | null;
  /** Called when a new picture or cover was saved, so the rest of the screen stays in step. */
  onImageChange: (field: "logo_url" | "cover_url", url: string) => void;
  /** Brand colours, used for the banner when no cover image is set. */
  colors: { primary: string; secondary: string };
}

/**
 * The top of the Business screen: a wide cover banner, the logo tile overlapping it, the name and tagline,
 * and one line of facts. The logo and cover save the moment a file is chosen, like any profile picture.
 */
export function BusinessHeader({ brandId, name, tagline, industry, regionCount, platformCount, status, logoUrl: logo, coverUrl: cover, onImageChange, colors }: BusinessHeaderProps) {
  const [busy, setBusy] = useState<BrandUploadKind | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  async function onPick(kind: "logo" | "brand-cover", file: File | undefined) {
    if (!file) return;
    setMessage(null);
    setBusy(kind);
    try {
      const up = await uploadBrandFile(kind, file, brandId);
      if (!up.url) {
        setMessage({ ok: false, text: "Uploaded and checked, but it cannot be shown until the media domain is connected." });
        return;
      }
      const field = kind === "logo" ? "logo_url" : "cover_url";
      const res = await setBrandImageAction(brandId, field, up.url);
      if (res.error) throw new Error(res.error);
      onImageChange(field, up.url);
      setMessage({ ok: true, text: kind === "logo" ? "Profile picture updated." : "Cover image updated." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Upload failed." });
    } finally {
      setBusy(null);
      if (logoRef.current) logoRef.current.value = "";
      if (coverRef.current) coverRef.current.value = "";
    }
  }

  const regions = regionCount ? `${regionCount} region${regionCount === 1 ? "" : "s"}` : "Global";
  const platforms = `${platformCount} platform${platformCount === 1 ? "" : "s"}`;
  const initial = name.trim().charAt(0).toUpperCase() || "B";

  return (
    <div className="card !p-0 overflow-hidden">
      {/* Cover banner */}
      <div
        className="group relative w-full"
        style={{
          aspectRatio: "1709 / 285",
          minHeight: 110,
          backgroundColor: "var(--bg-page)",
          backgroundImage: cover
            ? `url('${cover}')`
            : `radial-gradient(ellipse at 20% 20%, ${colors.primary}55, transparent 60%), radial-gradient(ellipse at 85% 80%, ${colors.secondary}55, transparent 60%)`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <button
          type="button"
          onClick={() => coverRef.current?.click()}
          disabled={busy !== null}
          title="Change cover image"
          aria-label="Change cover image"
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-60"
        >
          {busy === "brand-cover" ? <Spinner className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
        </button>
        <input ref={coverRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void onPick("brand-cover", e.target.files?.[0])} />
      </div>

      <div className="px-6 pb-5">
        {/* Logo tile overlapping the banner. It needs its own stacking level: the banner is positioned and would paint over it. */}
        <div className="group/logo relative z-10 -mt-12 mb-3 w-fit">
          <div
            className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl text-3xl font-semibold text-primary"
            style={{ background: "var(--bg-layer3)", border: "4px solid var(--bg-card)", boxShadow: "0 4px 16px rgba(0,0,0,0.4)" }}
          >
            {logo ? <img src={logo} alt={`${name} logo`} className="h-full w-full object-cover" /> : <span aria-hidden="true">{initial}</span>}
          </div>
          <button
            type="button"
            onClick={() => logoRef.current?.click()}
            disabled={busy !== null}
            title="Change profile picture"
            aria-label="Change profile picture"
            className="absolute bottom-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity focus-visible:opacity-100 group-hover/logo:opacity-100 disabled:opacity-60"
          >
            {busy === "logo" ? <Spinner className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
          </button>
          <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void onPick("logo", e.target.files?.[0])} />
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{name}</h1>
        {tagline && <p className="mt-1 text-sm text-secondary">{tagline}</p>}

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          {industry && (
            <>
              <span>{industry}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>{regions}</span>
          <span aria-hidden="true">·</span>
          <span>{platforms}</span>
          <span aria-hidden="true">·</span>
          <span className="capitalize" style={{ color: status === "active" ? "var(--accent-green)" : "var(--accent-orange)" }}>
            {status}
          </span>
        </div>

        {message && (
          <p role="status" className={`mt-3 text-xs ${message.ok ? "text-primary" : "text-destructive"}`}>
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
