import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MANUAL_GROUPS, MANUAL_PROMISES, MANUAL_QUICK_START, MANUAL_WORDS, SCREEN_ACCESS, canOpenScreen, visibleManual } from "../src/manual";
import { ACCESS_FEATURES } from "../src/team-access";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const entries = MANUAL_GROUPS.flatMap((g) => g.entries);

// ---- who sees what: the same rule as the menu ----
assert.equal(canOpenScreen("team", "editor", []), false);
assert.equal(canOpenScreen("team", "admin", []), true);
assert.equal(canOpenScreen("platform", "viewer", []), false);
assert.equal(canOpenScreen("channels", "owner", []), true);
// Business is the "brand" feature and Automations belongs to Leads: "None" there hides them
assert.equal(canOpenScreen("business", "editor", [{ feature: "brand", level: "none" }]), false);
assert.equal(canOpenScreen("automations", "editor", [{ feature: "leads", level: "none" }]), false);
assert.equal(canOpenScreen("studio", "viewer", [{ feature: "studio", level: "view" }]), true);
assert.equal(canOpenScreen("settings", "viewer", []), true);

const limited = visibleManual("editor", [{ feature: "video_studio", level: "none" }]);
const shown = limited.groups.flatMap((g) => g.entries.map((e) => e.id));
for (const hidden of ["video_studio", "team", "platform", "channels"]) assert.ok(!shown.includes(hidden), hidden);
assert.ok(shown.includes("studio") && shown.includes("signing_in"));
assert.ok(!limited.quickStart.some((s) => s.id === "channels"), "a step for a screen you cannot open is left out");

// every access switch on Team & access controls some screen here
for (const f of ACCESS_FEATURES) assert.ok(Object.values(SCREEN_ACCESS).some((a) => a.feature === f.key) || f.key === "team", `no screen for ${f.key}`);

// ---- every menu item is in the manual, and every "Open" button goes somewhere ----
const sidebar = readFileSync(join(root, "apps/web/src/components/Sidebar.tsx"), "utf8");
const menu = [...sidebar.matchAll(/key: "(\w+)", label: "([^"]+)", href: "([^"]+)"/g)].map((m) => ({ key: m[1]!, label: m[2]!, href: m[3]! }));
assert.ok(menu.length > 15, "the menu was not read");
for (const item of menu) {
  assert.ok(item.key in SCREEN_ACCESS, `no access rule for ${item.key}`);
  if (item.key === "manual") continue;
  const entry = entries.find((e) => e.id === item.key);
  assert.ok(entry, `the manual is missing ${item.label}`);
  assert.equal(entry.label, item.label);
  assert.equal(entry.href, item.href);
}
for (const e of entries) assert.ok(existsSync(join(root, "apps/web/src/app", e.href, "page.tsx")), `no page for ${e.href}`);
for (const s of MANUAL_QUICK_START) assert.ok(entries.some((e) => e.id === s.id), s.id);

// ---- a button named in “quotes” must exist in the app ----
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === "manual" ? [] : sources(path);
    return /\.tsx?$/.test(name) && name !== "manual.ts" ? [readFileSync(path, "utf8")] : [];
  });
}
const app = [...sources(join(root, "apps/web/src")), ...sources(join(root, "packages/shared/src"))]
  .join("\n")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const written = JSON.stringify([MANUAL_GROUPS, MANUAL_QUICK_START, MANUAL_WORDS, MANUAL_PROMISES]);
const labels = [...new Set([...written.matchAll(/“([^”]+)”/g)].map((m) => m[1]!))];
assert.ok(labels.length > 40, "the button names were not read");
const missing = labels.filter((l) => !app.includes(l));
assert.deepEqual(missing, [], `named in the manual but not in the app: ${missing.join(", ")}`);

console.log(`manual checks: ok (${entries.length} screens, ${labels.length} button names)`);
