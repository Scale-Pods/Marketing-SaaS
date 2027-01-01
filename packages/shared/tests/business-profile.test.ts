import assert from "node:assert/strict";
import { contactLinks, pagesToRead, profileStrength, socialLinks, websiteDetailsFrom, type ProfileFacts } from "../src/business-profile";

// ---- social pages: the company's own, never a share button or a single post ----
assert.deepEqual(
  socialLinks([
    "https://www.facebook.com/sharer/sharer.php?u=https://acme.com", "https://twitter.com/intent/tweet?text=hi", "https://x.com/share", "https://www.instagram.com/p/Cabc/",
    "https://www.youtube.com/watch?v=1", "https://www.linkedin.com/in/the-founder", "https://evil.example/instagram.com/acme",
    "https://www.facebook.com/AcmePage", "https://instagram.com/acme/", "https://www.linkedin.com/company/acme/", "https://x.com/acme", "https://www.youtube.com/@acme", "https://instagram.com/second",
  ]),
  { facebook: "https://www.facebook.com/AcmePage", instagram: "https://www.instagram.com/acme", linkedin: "https://www.linkedin.com/company/acme", twitter: "https://x.com/acme", youtube: "https://www.youtube.com/@acme" },
);
assert.deepEqual(socialLinks(["javascript:alert(1)", "", "/about", "not a link"]), {});

// ---- contact ----
assert.deepEqual(contactLinks(["mailto:?subject=x", "mailto:hello%40acme.com?subject=Hi", "tel:+91 98765 43210", "tel:abc"]), { email: "hello@acme.com", phone: "+91 98765 43210" });
assert.deepEqual(contactLinks(["mailto:%E0%A4%A", "mailto:a@b", "tel:12", "https://acme.com"]), { email: null, phone: null });

// ---- which other pages are read: this website only, one of each kind, no files ----
const links = ["/", "/blog/about-time", "/about", "/about-us/team", "/services/seo", "/services", "https://www.acme.com/pricing#x", "https://other.com/about", "https://acme.com:8443/about", "/about.pdf", "mailto:a@acme.com", "http://[bad"];
assert.deepEqual(pagesToRead("https://acme.com/", links), ["https://acme.com/about", "https://www.acme.com/pricing"]);
assert.deepEqual(pagesToRead("https://acme.com/", links, 3), ["https://acme.com/about", "https://www.acme.com/pricing", "https://acme.com/services"]);
assert.deepEqual(pagesToRead("https://acme.com/about", ["/about", "/about/"]), [], "never the same page again");
assert.deepEqual(pagesToRead("https://acme.com", []), []);

// ---- what was found is checked again before it is shown or saved ----
const found = websiteDetailsFrom({ website: "https://acme.com", pages: ["https://acme.com", 4], description: "  Robots.  ", tagline: "", industry: 7, products_services: "x".repeat(9000), social_urls: { instagram: "https://instagram.com/acme", youtube: "javascript:alert(1)" }, contact_email: "a@acme.com" })!;
assert.equal(found.description, "Robots.");
assert.deepEqual([found.tagline, found.industry, found.target_audience, found.contact_phone], [null, null, null, null]);
assert.equal(found.products_services!.length, 1500);
assert.deepEqual(found.social_urls, { instagram: "https://www.instagram.com/acme" });
assert.deepEqual(found.pages, ["https://acme.com"]);
for (const bad of [null, undefined, "text", {}, { website: 3 }]) assert.equal(websiteDetailsFrom(bad), null);

// ---- profile strength ----
const none: ProfileFacts = { competitors: 0, hasLogo: false };
const all: ProfileFacts = { description: "We bake", products_services: "Bread", target_audience: "Offices", goals: "Leads", brand_voice_summary: "Warm", website_url: "https://a.co", social_urls: { instagram: "https://instagram.com/a" }, competitors: 1, hasLogo: true };
assert.equal(profileStrength(none).score, 0);
assert.equal(profileStrength(none).next?.id, "description");
assert.equal(profileStrength(all).score, 100);
assert.equal(profileStrength(all).next, null);
assert.equal(profileStrength(all).parts.reduce((s, p) => s + p.points, 0), 100);
assert.equal(profileStrength({ ...all, goals: "  " }).next?.id, "goals", "spaces are not an answer");
assert.equal(profileStrength({ ...all, social_urls: { instagram: "" } }).next?.id, "social_urls");
assert.ok(profileStrength({ ...none, description: "We bake", products_services: "Bread", target_audience: "Offices" }).label === "Good", "the three first answers are enough to go on");

console.log("business profile rules OK");
