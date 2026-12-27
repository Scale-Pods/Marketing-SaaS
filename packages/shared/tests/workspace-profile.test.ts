import assert from "node:assert/strict";
import { ACCESS_FEATURES, differsFromRole, offeredLevels, ROLE_TEMPLATES, roleSummary } from "../src/team-access";
import { ORG_KINDS, TEAM_SIZES, planAdvice } from "../src/workspace-profile";
import { setupSteps } from "../src/setup";

// The values are the ones the database accepts (migration 20261227000058).
assert.deepEqual(TEAM_SIZES.map((s) => s.value), ["solo", "2_5", "6_10", "11_50", "50_plus"]);
assert.deepEqual(ORG_KINDS.map((k) => k.value), ["business", "agency", "creator", "other"]);

// The advice must not promise more seats than the plan has: trial 5, Pro 5, Agency 15.
assert.equal(planAdvice(null), null);
assert.equal(planAdvice("solo"), null, "one person fits any plan, so nothing to warn about");
assert.equal(planAdvice("2_5")?.plan, "pro");
assert.match(planAdvice("6_10")!.text, /trial has 5 seats/i);
assert.equal(planAdvice("6_10")?.plan, "agency");
assert.match(planAdvice("11_50")!.text, /15/);
assert.equal(planAdvice("50_plus")?.plan, "enterprise");

// Ready-made roles only use screens and levels that exist, and never let a custom role manage people.
assert.ok(ROLE_TEMPLATES.length >= 5);
for (const t of ROLE_TEMPLATES) {
  assert.ok(t.name.length >= 1 && t.name.length <= 40 && !["owner", "admin", "editor", "reviewer", "viewer"].includes(t.name.toLowerCase()), t.name);
  for (const [key, level] of Object.entries(t.levels)) {
    const feature = ACCESS_FEATURES.find((f) => f.key === key);
    assert.ok(feature, `${t.name}: unknown screen ${key}`);
    assert.ok(offeredLevels(feature!).includes(level), `${t.name}: ${key} has no level ${level}`);
    if (key === "team") assert.ok(level === "none" || level === "view", `${t.name} must not manage people`);
  }
}

// The one-line summary says what the role can do, not what it can only look at.
assert.equal(roleSummary({}), "Cannot open any screen yet.");
assert.match(roleSummary({ review: "full" }), /approve/i);
assert.doesNotMatch(roleSummary({ review: "view" }), /approve/i);
assert.match(roleSummary({ board: "full" }), /assign/i);
assert.match(roleSummary({ publishing: "edit" }), /publish/i);
assert.match(roleSummary({ studio: "full" }), /create/i);
assert.match(roleSummary({ calendar: "view" }), /look/i);

// "Invite your team" is offered to teams that are still one person, never to someone working alone.
const facts = { hasBusinessProfile: true, channels: 0, reports: 0, approvedPlans: 0, posts: 0 };
const features = ACCESS_FEATURES.map((f) => ({ feature: f.key, level: "full" }));
const has = (teamSize: string | null, people: number, role = "owner") => setupSteps({ ...facts, teamSize, people }, role, features).find((s) => s.id === "team");
assert.equal(has("2_5", 1)?.done, false);
assert.equal(has("2_5", 2)?.done, true);
assert.equal(has("solo", 1), undefined);
assert.equal(has(null, 1), undefined, "workspaces made before the question are left alone");
assert.equal(has("2_5", 1, "editor"), undefined, "only owners and admins can invite");

// A person still matches their role until someone changes one of their screens.
assert.equal(differsFromRole({ studio: "full" }, { studio: "full", brand: "none" }), false);
assert.equal(differsFromRole({ studio: "full" }, { studio: "edit" }), true);
assert.equal(differsFromRole({}, { board: "edit" }), true);

console.log("workspace profile: ok");
