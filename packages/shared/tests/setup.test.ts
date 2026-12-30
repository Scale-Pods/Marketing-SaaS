import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hasScreen } from "./screens";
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

// ---- setting up that is not a step of the journey (that is in journey.test.ts) ----
const team = { channels: 0, people: 1, teamSize: "2-5" };
assert.deepEqual(setupSteps({ channels: 0 }, "owner", []).map((s) => s.id), ["channels"]);
assert.deepEqual(setupSteps(team, "owner", []).map((s) => s.id), ["channels", "team"]);
assert.deepEqual(setupSteps({ ...team, teamSize: "solo" }, "admin", []).map((s) => s.id), ["channels"], "someone working alone is not asked to invite");
for (const role of ["editor", "viewer"]) assert.deepEqual(setupSteps(team, role, []), [], "only owners and admins connect channels and invite");
assert.deepEqual(setupSteps({ ...team, channels: 2 }, "owner", []).filter((s) => s.done).map((s) => s.id), ["channels"]);
for (const s of setupSteps(team, "owner", [])) assert.ok(hasScreen(s.href), `no page for ${s.href}`);

// ---- a new customer is never handed another company's details ----
const screens = ["SetupSteps.tsx", "WorkspaceCreationCard.tsx", "page.tsx"].map((f) => readFileSync(join(root, "apps/web/src/app/onboarding", f), "utf8")).join("\n");
assert.ok(!/scalepods\.co|hours saved|Customer Study|useState\("(?!")[^"]{12,}"\)/i.test(screens), "a setup screen starts with filled-in text");

console.log("setup checks: ok");
