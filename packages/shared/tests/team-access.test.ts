import assert from "node:assert/strict";
import { ACCESS_FEATURES, fallbackLevel, isCustomised, offeredLevels, roleDefault, shownLevel } from "../src/team-access";

const by = (key: string) => ACCESS_FEATURES.find((f) => f.key === key)!;

// only levels that change something are offered
assert.deepEqual(offeredLevels(by("calendar")), ["none", "view"]);
assert.deepEqual(offeredLevels(by("review")), ["none", "view", "full"]);
assert.deepEqual(offeredLevels(by("studio")), ["none", "view", "edit", "full"]);

// a stored level higher than what the screen offers is shown as the highest offered, never as more
assert.equal(shownLevel("full", by("calendar")), "view");
assert.equal(shownLevel("edit", by("review")), "view");
assert.equal(shownLevel("none", by("calendar")), "none");

assert.equal(fallbackLevel("owner"), "full");
assert.equal(fallbackLevel("editor"), "edit");
assert.equal(fallbackLevel("reviewer"), "view");
assert.equal(fallbackLevel("something"), "none");
assert.equal(roleDefault("reviewer", "review"), "full");
assert.equal(roleDefault("reviewer", "studio"), "view");
assert.equal(roleDefault("viewer", "review"), "view");

const all = (role: string) => Object.fromEntries(ACCESS_FEATURES.map((f) => [f.key, roleDefault(role, f.key)]));
for (const role of ["owner", "admin", "editor", "viewer", "reviewer"]) assert.equal(isCustomised(role, all(role)), false, role);
assert.equal(isCustomised("editor", { ...all("editor"), studio: "full" }), true);
// a difference that changes nothing on screen is not "customised"
assert.equal(isCustomised("editor", { ...all("editor"), calendar: "full" }), false);

// keys are unique: one row per feature
assert.equal(new Set(ACCESS_FEATURES.map((f) => f.key)).size, ACCESS_FEATURES.length);

console.log("team access: ok");
