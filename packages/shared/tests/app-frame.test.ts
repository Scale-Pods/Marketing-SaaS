import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appDir } from "./screens";

// The frame (menu and top bar) stays on screen between clicks and is not run again, so it protects nothing: every
// signed-in screen has to check for itself who is asking.
const files = readdirSync(join(appDir, "(app)"), { recursive: true, encoding: "utf8" });
const pages = files.filter((f) => /(^|[\\/])page\.tsx$/.test(f));
assert.ok(pages.length >= 36, `only ${pages.length} screens found`);
for (const page of pages) {
  const code = readFileSync(join(appDir, "(app)", page), "utf8");
  assert.match(code, /getAppContext\(|requireMfaOrRedirect\(/, `${page} does not check who is signed in`);
  assert.doesNotMatch(code, /<AppShell/, `${page} draws its own frame inside the shared one`);
}

// The sign-in gate lists the same screens, so that a link to one brings the person back to it after they sign in.
const gate = readFileSync(join(appDir, "..", "lib", "supabase", "middleware.ts"), "utf8");
const listed = /const PROTECTED = new Set\(\[([\s\S]*?)\]\)/.exec(gate)?.[1] ?? "";
for (const page of pages) {
  const first = page.split(/[\\/]/)[0]!;
  assert.ok(listed.includes(`"${first}"`), `/${first} is not in the sign-in list in lib/supabase/middleware.ts`);
}

console.log("app frame rules OK");
