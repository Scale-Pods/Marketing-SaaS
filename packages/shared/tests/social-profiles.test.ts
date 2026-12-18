import assert from "node:assert/strict";
import { ESTIMATED_CREDITS, cleanSearchTerm, cleanSearchTerms, estimateIntelligenceCredits, profileUrl, readablePlatforms, xHandle } from "../src";

// Only the platform's own profile addresses are accepted.
assert.equal(profileUrl("instagram", "https://www.instagram.com/scalepods.co/"), "https://www.instagram.com/scalepods.co");
assert.equal(profileUrl("instagram", "instagram.com/acme?igsh=abc"), "https://www.instagram.com/acme");
assert.equal(profileUrl("facebook", "https://www.facebook.com/profile.php?id=61578870099078"), "https://www.facebook.com/profile.php?id=61578870099078");
assert.equal(profileUrl("facebook", "https://m.facebook.com/AcmePage"), "https://www.facebook.com/AcmePage");
assert.equal(profileUrl("linkedin", "https://in.linkedin.com/company/scalepods-co"), "https://www.linkedin.com/company/scalepods-co");
assert.equal(profileUrl("youtube", "https://www.youtube.com/@Scalepods"), "https://www.youtube.com/@Scalepods");
assert.equal(profileUrl("twitter", "https://twitter.com/ScalePods_co"), "https://x.com/ScalePods_co");
assert.equal(xHandle("https://x.com/ScalePods_co"), "ScalePods_co");

for (const [platform, bad] of [
  ["instagram", "https://instagram.com.evil.example/acme"],
  ["instagram", "https://evil.example/instagram.com/acme"],
  ["instagram", "https://www.instagram.com/"],
  ["facebook", "https://www.facebook.com/profile.php?id=abc"],
  ["linkedin", "https://www.linkedin.com/in/a-person"],
  ["youtube", "javascript:alert(1)"],
  ["youtube", "https://user:pw@youtube.com/@a"],
  ["twitter", "https://x.com/a/status/1"],
  ["twitter", ""],
] as const) {
  assert.equal(profileUrl(platform, bad), null, `${platform}: ${bad}`);
}

// The estimate: the writing alone, or more when there are pages to read.
const base = ESTIMATED_CREDITS["intelligence.generate"]!;
assert.equal(estimateIntelligenceCredits({}), base);
assert.equal(estimateIntelligenceCredits(null), base);
const all = {
  instagram: "https://instagram.com/a",
  facebook: "https://facebook.com/a",
  linkedin: "https://linkedin.com/company/a",
  youtube: "https://youtube.com/@a",
  twitter: "https://x.com/a",
};
assert.deepEqual(readablePlatforms(all), ["instagram", "facebook", "linkedin", "youtube", "twitter"]);
// Reading all five is about $0.135 (14 credits), plus the two extra sections.
assert.equal(estimateIntelligenceCredits(all), base + 2 + 14);
assert.equal(estimateIntelligenceCredits({ instagram: "https://instagram.com/a" }), base + 1);
console.log("✓ social profile address and estimate tests PASSED");

// Search words typed by a customer: no search operators, no repeats, short words like "AI" kept.
assert.equal(cleanSearchTerm('  "AI"  site:evil.com  '), "AI site evil.com");
assert.equal(cleanSearchTerm("#"), null);
assert.equal(cleanSearchTerm("a"), null);
assert.deepEqual(cleanSearchTerms(["AI", "ai", "CRM automation", "x".repeat(80), ""]), ["AI", "CRM automation", "x".repeat(60)]);
assert.equal(cleanSearchTerms(["a1", "b2", "c3", "d4", "e5", "f6", "g7"]).length, 6);
console.log("✓ search term tests PASSED");
