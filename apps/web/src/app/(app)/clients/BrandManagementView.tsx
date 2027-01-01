"use client";

import { useState } from "react";
import { normalizePlatform } from "@growth-os/shared";
import { LogoUpload } from "@/components/LogoUpload";
import { clsx } from "clsx";
import {
  Building2,
  Palette,
  Volume2,
  Layers,
  Plus,
  Save,
  Check,
  AlertCircle,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { BusinessHeader } from "./BusinessHeader";
import { ApprovedFacts } from "./ApprovedFacts";
import { ProfileTab, type BrandAssetItem } from "./ProfileTab";
import {
  saveBrandKitAction,
  saveBrandVoiceAction,
  createBrandAction,
  switchBrandAction,
} from "./actions";
import type {
  Brand,
  BrandProfile,
  BrandKit,
  BrandVoice,
  BrandFact,
  Competitor,
  Organization,
  OrgRole,
} from "@growth-os/db";

interface BrandManagementViewProps {
  currentOrg: Organization;
  currentBrand: Brand;
  brands: Brand[];
  profile: BrandProfile | null;
  kit: BrandKit | null;
  voice: BrandVoice | null;
  facts: BrandFact[];
  /** Platforms with a working connection. */
  connectedPlatforms: string[];
  competitors: Competitor[];
  assets: BrandAssetItem[];
  /** Each brand's logo address, by brand id, for the All Brands list. */
  brandLogos: Record<string, string>;
  userRole: OrgRole;
}

type TabKey = "profile" | "kit" | "voice" | "brands";

export function BrandManagementView({
  currentOrg,
  currentBrand,
  brands,
  profile: initialProfile,
  kit: initialKit,
  voice: initialVoice,
  facts,
  connectedPlatforms,
  competitors: initialCompetitors,
  assets,
  brandLogos,
  userRole: _userRole,
}: BrandManagementViewProps) {
  const [activeTab, setActiveTab] = useState<TabKey>("profile");
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // The profile and name can change on the Profile tab, and the header above shows them.
  const [profile, setProfile] = useState(initialProfile);
  const [brandName, setBrandName] = useState(currentBrand.name);
  const [logoUrl, setLogoUrl] = useState<string | null>(initialKit?.logo_url ?? null);
  const [coverUrl, setCoverUrl] = useState<string | null>(initialKit?.cover_url ?? null);

  // Forms dynamic fields
  const [toneInput, setToneInput] = useState(initialVoice?.tone_words?.join(", ") || "");
  const [bannedInput, setBannedInput] = useState(initialVoice?.banned_words?.join(", ") || "");
  const [ctasInput, setCtasInput] = useState(initialVoice?.approved_ctas?.join("\n") || "");
  const [hashtagsInput, setHashtagsInput] = useState(initialVoice?.preferred_hashtags?.join(", ") || "");

  // New Brand modal
  const [newBrandName, setNewBrandName] = useState("");
  const [showNewBrandModal, setShowNewBrandModal] = useState(false);

  // Color Kit state
  const [primaryColor, setPrimaryColor] = useState(initialKit?.colors?.primary || "#B1D997");
  const [secondaryColor, setSecondaryColor] = useState(initialKit?.colors?.secondary || "#63A5E7");
  const [accentColor, setAccentColor] = useState(initialKit?.colors?.accent || "#CC6B49");
  const [headingFont, setHeadingFont] = useState(initialKit?.fonts?.heading || "Instrument Serif");
  const [bodyFont, setBodyFont] = useState(initialKit?.fonts?.body || "Inter");

  const showBanner = (type: "success" | "error", text: string) => {
    setStatusMessage({ type, text });
    setTimeout(() => setStatusMessage(null), 4500);
  };

  // 2. Save Brand Kit
  const handleSaveKit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    const fd = new FormData(e.currentTarget);
    fd.set("color_primary", primaryColor);
    fd.set("color_secondary", secondaryColor);
    fd.set("color_accent", accentColor);
    fd.set("font_heading", headingFont);
    fd.set("font_body", bodyFont);
    const res = await saveBrandKitAction(currentBrand.id, fd);
    setSaving(false);
    if (res.error) showBanner("error", res.error);
    else {
      if (res.data) setLogoUrl(res.data.logo_url ?? null);
      showBanner("success", "Visual Identity & Brand Kit saved.");
    }
  };

  // 3. Save Voice
  const handleSaveVoice = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    const fd = new FormData(e.currentTarget);
    fd.set("tone_words", toneInput);
    fd.set("banned_words", bannedInput);
    fd.set("approved_ctas", ctasInput);
    fd.set("preferred_hashtags", hashtagsInput);
    const res = await saveBrandVoiceAction(currentBrand.id, fd);
    setSaving(false);
    if (res.error) showBanner("error", res.error);
    else showBanner("success", "Brand Voice & Guidelines saved.");
  };

  // 7. Create Brand
  const handleCreateBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBrandName.trim()) return;
    setSaving(true);
    const res = await createBrandAction(currentOrg.id, newBrandName);
    setSaving(false);
    if (res.error) {
      showBanner("error", res.error);
    } else {
      setShowNewBrandModal(false);
      setNewBrandName("");
      showBanner("success", `Brand "${res.data?.name}" created successfully.`);
      window.location.reload();
    }
  };

  return (
    <div className="space-y-6">
      {/* Status Alert Banner */}
      {statusMessage && (
        <div
          className={clsx(
            "panel !p-3.5 text-xs flex items-center justify-between animate-in fade-in duration-200",
            statusMessage.type === "success"
              ? "!bg-primary/10 text-primary"
              : "!bg-destructive/10 text-destructive"
          )}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === "success" ? (
              <Check className="w-4 h-4" />
            ) : (
              <AlertCircle className="w-4 h-4" />
            )}
            <span className="font-medium">{statusMessage.text}</span>
          </div>
        </div>
      )}

      <BusinessHeader
        brandId={currentBrand.id}
        name={brandName}
        tagline={profile?.tagline ?? null}
        industry={profile?.industry ?? null}
        regionCount={profile?.service_areas?.length ?? 0}
        platformCount={new Set([...connectedPlatforms, ...(profile?.target_platforms ?? []).map((p) => normalizePlatform(p) ?? p)]).size}
        status={currentBrand.status}
        logoUrl={logoUrl}
        coverUrl={coverUrl}
        onImageChange={(field, url) => (field === "logo_url" ? setLogoUrl(url) : setCoverUrl(url))}
        colors={{ primary: initialKit?.colors?.primary || "#B1D997", secondary: initialKit?.colors?.secondary || "#63A5E7" }}
      />

      {/* Tab Navigation Pill Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
        {[
          { key: "profile", label: "Profile & Audience", icon: Building2 },
          { key: "kit", label: "Logo & Visual Kit", icon: Palette },
          { key: "voice", label: "Voice & Tone", icon: Volume2 },
          { key: "brands", label: `All Brands (${brands.length})`, icon: Layers },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key as TabKey)}
              className={clsx(
                "px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-all duration-150",
                active
                  ? "bg-primary text-ctaText shadow-sm shadow-primary/20 scale-[1.02]"
                  : "text-muted-foreground hover:text-foreground hover:bg-fill-tertiary"
              )}
            >
              <Icon className={clsx("w-3.5 h-3.5", active ? "text-ctaText" : "text-muted-foreground")} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* The active tab */}
      <div className="space-y-6">
        <div className="space-y-6">
          {/* TAB 1: BUSINESS PROFILE */}
          {activeTab === "profile" && (
            <ProfileTab
              brandId={currentBrand.id}
              brandName={brandName}
              profile={profile}
              competitors={initialCompetitors}
              assets={assets}
              hasLogo={Boolean(logoUrl)}
              onOpenLogo={() => setActiveTab("kit")}
              onSaved={({ name, profile: saved }) => {
                setBrandName(name);
                setProfile(saved);
              }}
            />
          )}

          {/* TAB 2: BRAND KIT & VISUAL IDENTITY */}
          {activeTab === "kit" && (
            <Card className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-foreground">Visual Identity & Design Kit</h2>
                <p className="text-xs text-muted-foreground">
                  Custom colors, fonts, and assets applied automatically to all rendered graphics, carousels, and video clips.
                </p>
              </div>

              <form onSubmit={handleSaveKit} className="space-y-5">
                {/* Logos */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <LogoUpload
                    key={logoUrl ?? "no-logo"}
                    name="logo_url"
                    label="Light Logo"
                    hint="PNG, JPG or WebP, up to 5 MB (transparent background works best)"
                    brandId={currentBrand.id}
                    defaultValue={logoUrl ?? ""}
                  />
                  <LogoUpload
                    name="logo_dark_url"
                    label="Dark Logo"
                    hint="Used on dark slide templates"
                    brandId={currentBrand.id}
                    defaultValue={initialKit?.logo_dark_url || ""}
                  />
                </div>

                {/* Color Palette */}
                <div>
                  <label className="label mb-2 block font-semibold">6-Point Palette Swatches</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="panel !p-3 space-y-1.5">
                      <div className="text-[10px] font-semibold text-muted-foreground uppercase">Primary / CTA</div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={primaryColor}
                          onChange={(e) => setPrimaryColor(e.target.value)}
                          className="w-8 h-8 rounded-lg cursor-pointer bg-transparent border-0"
                        />
                        <input
                          type="text"
                          value={primaryColor}
                          onChange={(e) => setPrimaryColor(e.target.value)}
                          className="input text-xs font-mono uppercase"
                        />
                      </div>
                    </div>

                    <div className="panel !p-3 space-y-1.5">
                      <div className="text-[10px] font-semibold text-muted-foreground uppercase">Secondary / Info</div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={secondaryColor}
                          onChange={(e) => setSecondaryColor(e.target.value)}
                          className="w-8 h-8 rounded-lg cursor-pointer bg-transparent border-0"
                        />
                        <input
                          type="text"
                          value={secondaryColor}
                          onChange={(e) => setSecondaryColor(e.target.value)}
                          className="input text-xs font-mono uppercase"
                        />
                      </div>
                    </div>

                    <div className="panel !p-3 space-y-1.5">
                      <div className="text-[10px] font-semibold text-muted-foreground uppercase">Accent / Warm</div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="w-8 h-8 rounded-lg cursor-pointer bg-transparent border-0"
                        />
                        <input
                          type="text"
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="input text-xs font-mono uppercase"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Fonts */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="label mb-1.5 block">Heading Typography</label>
                    <select
                      value={headingFont}
                      onChange={(e) => setHeadingFont(e.target.value)}
                      className="input text-xs"
                    >
                      <option value="Instrument Serif">Instrument Serif (ScalePods Classic)</option>
                      <option value="Playfair Display">Playfair Display</option>
                      <option value="Space Grotesk">Space Grotesk</option>
                      <option value="Inter">Inter</option>
                      <option value="Outfit">Outfit</option>
                    </select>
                  </div>
                  <div>
                    <label className="label mb-1.5 block">Body Typography</label>
                    <select
                      value={bodyFont}
                      onChange={(e) => setBodyFont(e.target.value)}
                      className="input text-xs"
                    >
                      <option value="Inter">Inter (Optimized Legibility)</option>
                      <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                      <option value="DM Sans">DM Sans</option>
                      <option value="Roboto">Roboto</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="label mb-1.5 block">Image Style & Aesthetic Guidelines</label>
                  <textarea
                    name="image_style_notes"
                    rows={2}
                    defaultValue={initialKit?.image_style_notes || ""}
                    placeholder="e.g. Modern dark glassmorphism, 3D clay illustrations, minimalist editorial, clean gradients..."
                    className="input text-xs resize-none"
                  />
                </div>

                <div className="pt-2 flex justify-end">
                  <button type="submit" disabled={saving} className="btn-primary text-xs px-5 py-2.5">
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? "Saving Kit..." : "Save Brand Kit"}</span>
                  </button>
                </div>
              </form>
            </Card>
          )}

          {/* TAB 3: BRAND VOICE & GUIDELINES */}
          {activeTab === "voice" && (
            <Card className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-foreground">Brand Voice, Tone & Guardrails</h2>
                <p className="text-xs text-muted-foreground">
                  Define exact tone traits, prohibited words, approved calls to action, and hashtags.
                </p>
              </div>

              <form onSubmit={handleSaveVoice} className="space-y-4">
                <div>
                  <label className="label mb-1.5 block">Tone Words (Comma-separated)</label>
                  <input
                    type="text"
                    value={toneInput}
                    onChange={(e) => setToneInput(e.target.value)}
                    placeholder="e.g. Bold, Analytical, Action-oriented, Direct, Empathetic"
                    className="input text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {toneInput.split(",").map((t) => t.trim()).filter(Boolean).map((t, idx) => (
                      <span key={idx} className="badge">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="label mb-1.5 block text-primary font-semibold">DO Examples (Good Copy Style)</label>
                    <textarea
                      name="do_examples"
                      rows={3}
                      defaultValue={initialVoice?.do_examples || ""}
                      placeholder="e.g. Open with a surprising fact. Keep sentences under 15 words. Use bullet points for takeaways."
                      className="input text-xs resize-none"
                    />
                  </div>
                  <div>
                    <label className="label mb-1.5 block text-destructive font-semibold">DON'T Examples (Fluff to Avoid)</label>
                    <textarea
                      name="dont_examples"
                      rows={3}
                      defaultValue={initialVoice?.dont_examples || ""}
                      placeholder="e.g. Never use corporate jargon. Avoid empty adjectives like 'revolutionary' or 'ultimate'."
                      className="input text-xs resize-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="label mb-1.5 block text-destructive font-semibold">
                    Banned Words & Phrases (Strictly Prohibited)
                  </label>
                  <input
                    type="text"
                    value={bannedInput}
                    onChange={(e) => setBannedInput(e.target.value)}
                    placeholder="e.g. game-changer, synergy, unlock, unleash, paradigm shift, 10x"
                    className="input text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {bannedInput.split(",").map((b) => b.trim()).filter(Boolean).map((b, idx) => (
                      <span key={idx} className="badge-orange">
                        ✕ {b}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="label mb-1.5 block font-semibold">
                    Approved Calls to Action (CTAs, One per line)
                  </label>
                  <textarea
                    rows={3}
                    value={ctasInput}
                    onChange={(e) => setCtasInput(e.target.value)}
                    placeholder="Book a 15-min strategy session&#10;Try Growth OS free&#10;Download the 2026 B2B Playbook"
                    className="input text-xs font-mono resize-none"
                  />
                </div>

                <div>
                  <label className="label mb-1.5 block">Preferred Hashtags (Comma-separated)</label>
                  <input
                    type="text"
                    value={hashtagsInput}
                    onChange={(e) => setHashtagsInput(e.target.value)}
                    placeholder="#GrowthOS, #ScalePods, #B2BMarketing"
                    className="input text-xs"
                  />
                </div>

                <div className="pt-2 flex justify-end">
                  <button type="submit" disabled={saving} className="btn-primary text-xs px-5 py-2.5">
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? "Saving Voice..." : "Save Voice & Guardrails"}</span>
                  </button>
                </div>
              </form>
            </Card>
          )}

          {activeTab === "voice" && <ApprovedFacts key={currentBrand.id} brandId={currentBrand.id} initial={facts} />}

          {/* TAB 7: ALL BRANDS & PLAN LIMITS */}
          {activeTab === "brands" && (
            <Card className="space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Multi-Brand Management</h2>
                  <p className="text-xs text-muted-foreground">
                    Switch between brands or add new client brands for your workspace.
                  </p>
                </div>
                <button
                  onClick={() => setShowNewBrandModal(true)}
                  className="btn-primary text-xs px-3.5 py-2"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Brand</span>
                </button>
              </div>

              <div className="p-3 panel !bg-primary/10 text-xs flex items-center justify-between">
                <span className="text-foreground">
                  Workspace Plan: <strong className="capitalize">{currentOrg.plan_id}</strong> · Currently using{" "}
                  <strong>{brands.length}</strong> brand(s).
                </span>
                <span className="text-[11px] text-primary font-medium">Database Plan Limits Enforced</span>
              </div>

              <div className="space-y-2.5">
                {brands.map((b) => (
                  <div
                    key={b.id}
                    className={clsx(
                      "panel !p-4 flex items-center justify-between gap-4",
                      b.id === currentBrand.id
                        ? "ring-1 ring-primary/60 !bg-primary/10"
                        : "hover:bg-fill-secondary"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      {(() => {
                        // The active brand uses the live value, so a new logo shows at once without a reload.
                        const logo = b.id === currentBrand.id ? logoUrl : brandLogos[b.id];
                        return (
                          <div className="w-9 h-9 shrink-0 overflow-hidden rounded-xl bg-primary/20 text-primary flex items-center justify-center font-semibold text-sm">
                            {logo ? <img src={logo} alt={`${b.name} logo`} className="h-full w-full object-cover" /> : <span aria-hidden="true">{b.name.charAt(0).toUpperCase()}</span>}
                          </div>
                        );
                      })()}
                      <div>
                        <div className="text-xs font-semibold text-foreground flex items-center gap-2">
                          <span>{b.name}</span>
                          {b.id === currentBrand.id && (
                            <Badge tone="green">Current Active</Badge>
                          )}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          Status: {b.status} · Created: {new Date(b.created_at).toLocaleDateString()}
                        </div>
                      </div>
                    </div>

                    {b.id !== currentBrand.id && (
                      <button
                        onClick={() => switchBrandAction(b.id)}
                        className="btn-ghost text-xs px-3 py-1.5"
                      >
                        Switch to Brand
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

      </div>

      {/* Modal: Create New Brand */}
      {showNewBrandModal && (
        <div className="fixed inset-0 modal-overlay z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="modal-panel w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-foreground">Add New Brand</h3>
              <button
                onClick={() => setShowNewBrandModal(false)}
                className="text-muted-foreground hover:text-foreground text-sm"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              Create an additional brand under workspace <strong>{currentOrg.name}</strong>. Database triggers verify your plan tier allowance.
            </p>
            <form onSubmit={handleCreateBrand} className="space-y-4">
              <div>
                <label className="label mb-1.5 block">Brand Name</label>
                <input
                  type="text"
                  required
                  value={newBrandName}
                  onChange={(e) => setNewBrandName(e.target.value)}
                  placeholder="e.g. Apex Health, ScalePods AI"
                  className="input text-xs"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewBrandModal(false)}
                  className="btn-ghost text-xs px-3.5 py-2"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !newBrandName.trim()}
                  className="btn-primary text-xs px-4 py-2"
                >
                  {saving ? "Creating..." : "Create Brand"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
