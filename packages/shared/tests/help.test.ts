import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HELP_SCREENS,
  HELP_TOPICS,
  createAnswerFilter,
  describeHelpStatus,
  helpKnowledge,
  helpScreensFor,
  screenForJobKind,
  splitAnswer,
  starterQuestions,
  type HelpStatusFacts,
} from "../src/help";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../../..");

// ---- buttons are only made for screens the person can open ----
const ids = (role: string, features: { feature: string; level: string }[] = []) => helpScreensFor(role, features).map((s) => s.id);
for (const managers of ["team", "channels", "billing", "data", "security", "platform"]) {
  assert.ok(ids("owner").includes(managers), managers);
  assert.ok(!ids("editor").includes(managers), `editor must not get ${managers}`);
}
assert.ok(ids("viewer").includes("notifications"));
assert.ok(!ids("editor", [{ feature: "publishing", level: "none" }]).includes("publishing"));
for (const s of HELP_SCREENS) assert.ok(existsSync(join(root, "apps/web/src/app", s.href, "page.tsx")), `no page for ${s.href}`);
for (const t of HELP_TOPICS) for (const s of t.screens) assert.ok(HELP_SCREENS.some((x) => x.id === s), `${t.id} names an unknown screen ${s}`);

// ---- what the assistant is told ----
const editor = helpKnowledge("editor", [{ feature: "video_studio", level: "none" }]);
assert.ok(!editor.includes("## Video Studio"), "a screen set to None is not described");
assert.ok(editor.includes("SCREENS THIS PERSON CANNOT OPEN") && editor.includes("Video Studio"));
assert.ok(helpKnowledge("owner", []).length < 40_000, "the knowledge must stay small enough to send every time");
assert.ok(helpKnowledge("owner", []).includes("IN THIS ORDER\n1. Business:"), "a new person is told where to start");

// ---- the SCREENS line becomes buttons and is never shown ----
const allowed = ["channels", "publishing", "calendar", "team"];
assert.deepEqual(splitAnswer("Do this.\nSCREENS: channels, publishing", allowed), { body: "Do this.", screens: ["channels", "publishing"] });
assert.deepEqual(splitAnswer("Do this.\n**SCREENS:** Channels, billing, https://evil.example, channels", allowed), { body: "Do this.", screens: ["channels"] });
assert.deepEqual(splitAnswer("SCREENS: channels, publishing, calendar, team", allowed).screens, ["channels", "publishing", "calendar"]);
assert.deepEqual(splitAnswer("No list here.", allowed), { body: "No list here.", screens: [] });

function stream(text: string, size: number): string {
  const f = createAnswerFilter();
  let out = "";
  for (let i = 0; i < text.length; i += size) out += f.push(text.slice(i, i + size));
  return out + f.end();
}
const answer = "Steps:\n1. Open Channels\n- **Sign** in\nSoon.\nSCREENS: channels";
for (const size of [1, 2, 3, 5, 7, 11, 200]) {
  assert.equal(stream(answer, size).trim(), "Steps:\n1. Open Channels\n- **Sign** in\nSoon.", `chunk size ${size}`);
  assert.equal(stream("Screenshots help.\nDone", size), "Screenshots help.\nDone", `a word that only starts like it, size ${size}`);
}

// the list tacked onto a sentence is hidden too, and ordinary words are not
assert.deepEqual(splitAnswer("I can only help with Growth OS. SCREENS: dashboard", ["dashboard"]), { body: "I can only help with Growth OS.", screens: ["dashboard"] });
assert.deepEqual(splitAnswer("Open it. **SCREENS:** team.", allowed), { body: "Open it.", screens: ["team"] });
for (const size of [1, 2, 3, 5, 7, 11, 200]) {
  assert.equal(stream("Only this app. SCREENS: dashboard", size), "Only this app.", `tail, size ${size}`);
  assert.equal(stream("Only this app. **SCREENS:** team\nBye", size), "Only this app.\nBye", `tail mid-answer, size ${size}`);
  for (const plain of ["Take SCREENSHOTS first.", "Your screens: two of them.", "See the S and SC marks"]) assert.equal(stream(plain, size), plain, `${plain} ${size}`);
}

// ---- workspace status ----
const facts: HelpStatusFacts = {
  role: "editor",
  planName: "Trial",
  trialEndsAt: "2027-01-31T00:00:00Z",
  paymentsSetUp: false,
  health: {
    now: new Date("2026-12-26T10:00:00Z"),
    workerSeenAt: "2026-12-26T09:59:30Z",
    waitingJobs: 0,
    publishingPaused: false,
    aiPaused: false,
    posts: { scheduled: 1, overdue: 0, failed: 1 },
    channels: { total: 1, broken: 1 },
    websites: { total: 0, broken: 0 },
    messages: { automations: 1, paused: 0, failed: 2 },
    ai: { credits: 42, trialEnded: false, failed: 0 },
    email: { state: "skipped", detail: "Email is not set up on this server yet." },
  },
  channels: [{ platform: "linkedin", status: "needs_reconnect" }],
  failures: [
    { at: "2026-12-25T10:00:00Z", what: "Post did not go out", why: "LinkedIn says the login has expired.", screen: "publishing" },
    { at: "2026-12-24T10:00:00Z", what: "Message not sent", why: "secret reason", screen: "leads" },
  ],
};
const text = describeHelpStatus(facts, [{ feature: "leads", level: "none" }]);
assert.ok(text.includes("Channel linkedin: needs reconnecting.") && text.includes("42 credits") && text.includes("login has expired"));
assert.ok(text.includes("Buying a plan is not switched on yet") && text.includes("not set up on this server"));
assert.ok(!text.includes("secret reason") && !text.includes("Comment messages"), "nothing from a screen set to None");
const blind = describeHelpStatus(facts, [{ feature: "publishing", level: "none" }, { feature: "leads", level: "none" }]);
assert.ok(!blind.includes("linkedin") && !blind.includes("login has expired"));

assert.equal(screenForJobKind("video.generate"), "video_studio");
assert.equal(screenForJobKind("data.export"), "data");
assert.equal(screenForJobKind("something.new"), "dashboard");
assert.equal(starterQuestions("/publishing")[0], "Why did my post fail?");
assert.equal(starterQuestions("/nowhere").length, 2);

// ---- a button named in “quotes” must exist in the app ----
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === "manual" || name === "help" ? [] : sources(path);
    return /\.tsx?$/.test(name) && name !== "manual.ts" && name !== "help.ts" ? [readFileSync(path, "utf8")] : [];
  });
}
const app = [...sources(join(root, "apps/web/src")), ...sources(join(root, "packages/shared/src"))]
  .join("\n")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const labels = [...new Set([...JSON.stringify(HELP_TOPICS).matchAll(/“([^”]+)”/g)].map((m) => m[1]!))];
assert.ok(labels.length > 8, "the button names were not read");
const missing = labels.filter((l) => !app.includes(l));
assert.deepEqual(missing, [], `named in the help topics but not in the app: ${missing.join(", ")}`);

console.log(`help checks: ok (${HELP_SCREENS.length} screens, ${HELP_TOPICS.length} topics, ${labels.length} button names)`);
