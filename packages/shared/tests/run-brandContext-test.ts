import assert from "node:assert";
import { buildBrandContext, renderPromptHeader } from "../src/brandContext";
import type { Brand, BrandProfile, BrandKit, BrandVoice, BrandFact, BrandPillar } from "@growth-os/db";

const mockBrand: Brand = {
  id: "brand-123",
  org_id: "org-456",
  name: "ScalePods",
  status: "active",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const mockProfile: Partial<BrandProfile> = {
  tagline: "Autonomous Marketing Operating System",
  industry: "AI & Marketing Automation",
  description: "Next-generation content marketing loop for high-growth tech brands.",
  products_services: "AI Studio, Carousel Studio, Video Studio, Auto Publishing",
  target_audience: "B2B SaaS Founders and Head of Marketing",
  goals: "10x organic reach and pipeline acceleration",
  website_url: "https://scalepods.co",
  social_urls: { linkedin: "https://linkedin.com/company/scalepods" },
};

const mockKit: Partial<BrandKit> = {
  logo_url: "https://scalepods.co/logo.svg",
  colors: {
    primary: "#B1D997",
    secondary: "#63A5E7",
    accent: "#CC6B49",
    background: "#04070D",
    text: "#FFFFFF",
  },
  fonts: {
    heading: "Instrument Serif",
    body: "Inter",
  },
};

const mockVoice: Partial<BrandVoice> = {
  tone_words: ["Bold", "Analytical", "Insightful"],
  do_examples: "Write concisely with punchy takeaways. Back claims with facts.",
  dont_examples: "Never use fluff, hollow hype or unsubstantiated stats.",
  banned_words: ["game-changer", "synergy", "revolutionize", "disrupt"],
  approved_ctas: ["Book a 15-min strategy session", "Try Growth OS free"],
  preferred_hashtags: ["#GrowthOS", "#B2BMarketing", "#ScalePods"],
};

const mockFacts: BrandFact[] = [
  {
    id: "fact-1",
    org_id: "org-456",
    brand_id: "brand-123",
    statement: "5 hours saved per content marketer each week",
    source: "ScalePods 2026 Customer Study",
    approved: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "fact-2",
    org_id: "org-456",
    brand_id: "brand-123",
    statement: "Unverified 200% ROI claim",
    source: null,
    approved: false, // Not approved!
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

const mockPillars: BrandPillar[] = [
  {
    id: "pil-1",
    org_id: "org-456",
    brand_id: "brand-123",
    name: "Growth Engine Strategy",
    description: "Deep frameworks on B2B lead generation",
    target_share_pct: 40,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "pil-2",
    org_id: "org-456",
    brand_id: "brand-123",
    name: "AI & Creative Systems",
    description: "Best practices for automated social publishing",
    target_share_pct: 60,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

console.log("Running BrandContext unit test suite...");

// 1. Test buildBrandContext
const ctx = buildBrandContext({
  brand: mockBrand,
  profile: mockProfile,
  kit: mockKit,
  voice: mockVoice,
  facts: mockFacts,
  pillars: mockPillars,
});

assert.strictEqual(ctx.name, "ScalePods", "Brand name mismatch");
assert.strictEqual(ctx.industry, "AI & Marketing Automation", "Industry mismatch");
assert.strictEqual(ctx.facts.length, 1, "Only approved facts must be retained");
assert.strictEqual(ctx.facts[0].statement, "5 hours saved per content marketer each week");
assert.ok(ctx.voice.bannedWords.includes("game-changer"), "Banned word missing");
assert.strictEqual(ctx.colors.primary, "#B1D997", "Primary color mismatch");
console.log("✓ buildBrandContext test PASSED");

// 2. Test renderPromptHeader
const header = renderPromptHeader(ctx);
assert.ok(header.includes("BRAND IDENTITY & VOICE FOR: SCALEPODS"), "Header title missing");
assert.ok(header.includes("5 hours saved per content marketer each week"), "Approved fact missing from prompt");
assert.ok(header.includes("game-changer"), "Banned words missing from prompt");
assert.ok(header.includes("If no approved fact fits, cite NO number or statistic"), "Metric safety rule missing");
assert.ok(!header.includes("Unverified 200% ROI claim"), "Unapproved fact leaked into prompt header!");
console.log("✓ renderPromptHeader metric-safety and fact-gate test PASSED");


// 3. "Only cite approved facts" toggle: on by default (strict), off relaxes sourcing but never allows invention
assert.strictEqual(ctx.onlyCiteApprovedFacts, true, "strict mode must be the default");
const lax = buildBrandContext({
  brand: mockBrand,
  profile: { ...mockProfile, only_cite_approved_facts: false },
  kit: mockKit,
  voice: mockVoice,
  facts: mockFacts,
  pillars: mockPillars,
});
assert.strictEqual(lax.onlyCiteApprovedFacts, false);
const laxHeader = renderPromptHeader(lax);
assert.ok(!laxHeader.includes("You may ONLY cite"), "strict wording must not appear when the toggle is off");
assert.ok(laxHeader.includes("5 hours saved per content marketer each week"), "approved facts still listed");
assert.ok(/never invent/i.test(laxHeader), "inventing figures is never allowed, even when relaxed");
assert.ok(!laxHeader.includes("Unverified 200% ROI claim"), "unapproved fact still never leaks");
const strictHeader = renderPromptHeader(
  buildBrandContext({ brand: mockBrand, profile: { ...mockProfile, only_cite_approved_facts: true }, facts: mockFacts })
);
assert.ok(strictHeader.includes("You may ONLY cite"), "strict wording present when on");
console.log("✓ only-cite-approved-facts toggle test PASSED");

// Business profile fields: guidelines, a one-line voice and the target platforms reach the AI, and stay out when empty
const withNew = buildBrandContext({
  brand: mockBrand,
  profile: { ...mockProfile, brand_guidelines: "Dark navy theme, sage accent.", brand_voice_summary: "Precise, no fluff.", target_platforms: ["linkedin", "youtube"] },
  voice: mockVoice,
});
assert.strictEqual(withNew.guidelines, "Dark navy theme, sage accent.");
assert.strictEqual(withNew.voice.summary, "Precise, no fluff.");
assert.deepStrictEqual(withNew.platforms, ["linkedin", "youtube"]);
const newHeader = renderPromptHeader(withNew);
assert.ok(newHeader.includes("Brand guidelines: Dark navy theme, sage accent."), "guidelines missing from prompt");
assert.ok(newHeader.includes("Brand voice in one line: Precise, no fluff."), "voice summary missing from prompt");
assert.ok(newHeader.includes("Publishes to: linkedin, youtube"), "platforms missing from prompt");
const bare = buildBrandContext({ brand: mockBrand, profile: mockProfile, voice: mockVoice });
const bareHeader = renderPromptHeader(bare);
assert.ok(!bareHeader.includes("Brand guidelines:") && !bareHeader.includes("Brand voice in one line:") && !bareHeader.includes("Publishes to:"), "empty fields must not appear");
assert.strictEqual(buildBrandContext({ brand: mockBrand, profile: { brand_guidelines: "x".repeat(5000) } }).guidelines.length, 3000, "guidelines are capped");
console.log("✓ business profile fields test PASSED");

// what was remembered is in the header, tidied, and only when there is something
const taught = buildBrandContext({ brand: mockBrand, lessons: ["  Keep captions\n short ", "", "No emojis"] });
assert.deepStrictEqual(taught.lessons, ["Keep captions short", "No emojis"]);
assert.match(renderPromptHeader(taught), /WHAT THEY PREFER[\s\S]*- Keep captions short\n- No emojis/);
assert.doesNotMatch(renderPromptHeader(buildBrandContext({ brand: mockBrand })), /WHAT THEY PREFER/);

console.log("\nAll brandContext unit tests PASSED successfully!");
