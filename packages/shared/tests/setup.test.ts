import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeWebsite, setupSteps, workspaceSlug } from "../src/setup";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const valid = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// ---- the workspace's short name is always one the database accepts ----
assert.equal(workspaceSlug("Acme Marketing"), "acme-marketing");
assert.equal(workspaceSlug("Café & Co."), "cafe-co");
assert.equal(workspaceSlug("AB"), "ab-workspace");
assert.equal(workspaceSlug("मार्केटिंग"), "workspace");
assert.equal(workspaceSlug("ScalePods", "4f2a"), "scalepods-4f2a");
for (const name of ["", "x", "--", "A".repeat(200), "a ".repeat(60), "  Hello   World  "]) {
  for (const suffix of ["", "9k2x"]) {
    const slug = workspaceSlug(name, suffix);
    assert.ok(valid.test(slug) && slug.length >= 3 && slug.length <= 48, `${JSON.stringify(name)} -> ${slug}`);
  }
}

// ---- websites as people type them ----
assert.equal(normalizeWebsite("  "), null);
assert.equal(normalizeWebsite("acme.com"), "https://acme.com");
assert.equal(normalizeWebsite("http://www.acme.co.in/about"), "http://www.acme.co.in/about");
for (const bad of ["acme", "javascript:alert(1)", "ftp://acme.com", "my company", "https://user:pw@acme.com"]) assert.equal(normalizeWebsite(bad), undefined, bad);

// ---- the getting-started list ----
const none = { hasBusinessProfile: false, channels: 0, reports: 0, approvedPlans: 0, posts: 0 };
assert.deepEqual(setupSteps(none, "owner", []).map((s) => s.id), ["business", "channels", "intelligence", "strategy", "studio"]);
assert.ok(!setupSteps(none, "editor", []).some((s) => s.id === "channels"), "only owners and admins connect channels");
assert.ok(!setupSteps(none, "editor", [{ feature: "studio", level: "none" }]).some((s) => s.id === "studio"));
assert.deepEqual(setupSteps(none, "viewer", []), []);
assert.deepEqual(setupSteps({ ...none, hasBusinessProfile: true, posts: 2 }, "owner", []).filter((s) => s.done).map((s) => s.id), ["business", "studio"]);
for (const s of setupSteps(none, "owner", [])) assert.ok(existsSync(join(root, "apps/web/src/app", s.href, "page.tsx")), `no page for ${s.href}`);

// ---- a new customer is never handed another company's details ----
const screens = ["SetupSteps.tsx", "WorkspaceCreationCard.tsx", "page.tsx"].map((f) => readFileSync(join(root, "apps/web/src/app/onboarding", f), "utf8")).join("\n");
assert.ok(!/scalepods\.co|hours saved|Customer Study|useState\("(?!")[^"]{12,}"\)/i.test(screens), "a setup screen starts with filled-in text");

console.log("setup checks: ok");
