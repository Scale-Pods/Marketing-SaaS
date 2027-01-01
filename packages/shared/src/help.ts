/**
 * The help assistant: what it knows, which screens it may send a person to, and the limits.
 * Everything here describes the app as it is today. A button named in “curly quotes” must exist in the app
 * (tests/help.test.ts checks that), so change this with the screens.
 */
import { MANUAL_GROUPS, MANUAL_PROMISES, MANUAL_WORDS, canOpenScreen, visibleManual, type ScreenFeatures } from "./manual";
import { assessHealth, JOB_KIND_LABELS, type HealthFacts } from "./health";

export const SUPPORT_LIMITS = {
  /** Questions per person in any 24 hours. */
  questionsPerDay: 30,
  /** Messages to the team per person in any 24 hours. */
  requestsPerDay: 5,
  /** All workspaces together, per calendar month. ScalePods pays this, not the customer. */
  monthlyCapUsd: 20,
  retentionDays: 90,
  maxQuestionChars: 1000,
  maxMessageChars: 4000,
  maxOutputTokens: 700,
  /** Earlier messages of the conversation sent along with a new question. */
  historyMessages: 8,
} as const;

/** Must have a price row in ai_cost_table and an entry in the model registry. */
export const SUPPORT_MODEL = "gpt-6-luna";

export interface HelpScreen {
  id: string;
  label: string;
  href: string;
}

/** Screens that are not in the menu but that a person can be sent to. */
const EXTRA_SCREENS: readonly (HelpScreen & { managerOnly?: boolean })[] = [
  { id: "billing", label: "Credits & billing", href: "/settings/billing", managerOnly: true },
  { id: "notifications", label: "Notifications", href: "/settings/notifications" },
  { id: "data", label: "Your data", href: "/settings/data", managerOnly: true },
  { id: "security", label: "Security & audit log", href: "/settings/security", managerOnly: true },
];

const MENU_SCREENS: readonly HelpScreen[] = MANUAL_GROUPS.flatMap((g) => g.entries)
  .filter((e) => e.id !== "signing_in")
  .map((e) => ({ id: e.id, label: e.label, href: e.href }));

export const HELP_SCREENS: readonly HelpScreen[] = [...MENU_SCREENS, ...EXTRA_SCREENS.map(({ id, label, href }) => ({ id, label, href }))];

const isManager = (role: string) => role === "owner" || role === "admin";

/** The screens this person can open, by the same rule as the menu. Buttons are only ever made for these. */
export function helpScreensFor(role: string, features: ScreenFeatures): HelpScreen[] {
  return HELP_SCREENS.filter((s) => {
    const extra = EXTRA_SCREENS.find((e) => e.id === s.id);
    return extra ? !extra.managerOnly || isManager(role) : canOpenScreen(s.id, role, features);
  });
}

// ------------------------------------------------------------------------------------------------------------------
// The answer ends with one line naming screens: "SCREENS: channels, publishing". It becomes buttons and is not shown.
// ------------------------------------------------------------------------------------------------------------------

const SCREENS_LINE = /^[\s*_`>#-]*SCREENS[*_`\s]*:(.*)$/i;
/** The same list tacked onto the end of a sentence, which models sometimes do. Capitals only, so prose is left alone. */
const SCREENS_TAIL = /[\s*_`]*\bSCREENS[*_`]*\s*:[*_`\s]*([A-Za-z_]*(?:\s*,\s*[A-Za-z_]*)*)[*_`.\s]*$/;
export const MAX_SCREEN_BUTTONS = 3;

/** One line split into what is shown and the screen list, if it carries one. */
function readLine(line: string): { shown: string; list: string | null } {
  const whole = line.match(SCREENS_LINE);
  if (whole) return { shown: "", list: whole[1]! };
  const tail = line.match(SCREENS_TAIL);
  return tail ? { shown: line.slice(0, tail.index), list: tail[1]! } : { shown: line, list: null };
}

export function splitAnswer(text: string, allowed: readonly string[]): { body: string; screens: string[] } {
  const lines = text.split("\n");
  const screens: string[] = [];
  const kept = lines.flatMap((line) => {
    const { shown, list } = readLine(line);
    if (list === null) return [shown];
    for (const raw of list.split(",")) {
      const id = raw.trim().toLowerCase().replace(/[^a-z_]/g, "");
      if (allowed.includes(id) && !screens.includes(id) && screens.length < MAX_SCREEN_BUTTONS) screens.push(id);
    }
    return shown ? [shown] : [];
  });
  return { body: kept.join("\n").trim(), screens };
}

/** How much of an unfinished line can be shown: the rest may still turn out to be the screen list. */
function safeLength(partial: string): number {
  const start = partial.replace(/^[\s*_`>#-]*/, "").toUpperCase();
  if (start.length <= 7 ? "SCREENS".startsWith(start) : start.startsWith("SCREENS")) return 0;
  let cut = partial.indexOf("SCREENS");
  // or the line ends part way through the word
  for (let n = 6; cut < 0 && n > 0; n--) if (partial.endsWith("SCREENS".slice(0, n))) cut = partial.length - n;
  if (cut < 0) cut = partial.length;
  return partial.slice(0, cut).replace(/[\s*_`]+$/, "").length;
}

/** For an answer arriving in pieces: passes text through and never lets the SCREENS line reach the screen. */
export function createAnswerFilter() {
  let line = ""; // the current, unfinished line
  let sent = 0; // how much of it has been passed on
  const take = (chunk: string): string => {
    let out = "";
    const parts = chunk.split("\n");
    for (let i = 0; i < parts.length; i++) {
      line += parts[i];
      const complete = i < parts.length - 1;
      if (complete) {
        const { shown, list } = readLine(line);
        if (list === null) out += line.slice(sent) + "\n";
        else if (shown) out += shown.slice(sent) + "\n";
        line = "";
        sent = 0;
      } else {
        const safe = safeLength(line);
        if (safe > sent) {
          out += line.slice(sent, safe);
          sent = safe;
        }
      }
    }
    return out;
  };
  return {
    push: take,
    /** Whatever was still held when the answer ended. */
    end(): string {
      const rest = readLine(line).shown.slice(sent);
      line = "";
      sent = 0;
      return rest;
    },
  };
}

// ------------------------------------------------------------------------------------------------------------------
// What it knows
// ------------------------------------------------------------------------------------------------------------------

/** To be approved by ScalePods: drafted from scalepods.co on 2026-12-26. */
export const HELP_COMPANY =
  "ScalePods builds AI-powered workflow automation and AI agents for growing businesses. " +
  "ScalePods Growth OS is its marketing product: one place to research, plan, create, review, publish and measure marketing for one or more brands. " +
  "Each company gets a private workspace. No other customer can see it.";

export interface HelpTopic {
  id: string;
  problem: string;
  help: string;
  screens: string[];
}

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "channel_connect",
    problem: "A social channel will not connect, or stopped working",
    help: "Channels are connected in Channels by an owner or admin, with “Connect New Channel”. “Check now” tests a connection and “Reconnect” fixes one that has stopped. Instagram needs a Business or Creator account. The plan limits how many channels can be connected. Meta and Google are still reviewing our app, so Facebook, Instagram or YouTube may refuse a connection: in that case contact the team.",
    screens: ["channels"],
  },
  {
    id: "post_failed",
    problem: "A post did not go out",
    help: "Publishing shows why under “Recent activity”, and a failed post offers “Retry now”. If the reason is the channel, reconnect it first. Posts that fall due while publishing is paused for the workspace are marked failed, not sent later.",
    screens: ["publishing", "channels", "calendar"],
  },
  {
    id: "no_credits",
    problem: "AI does not run: no credits, trial ended, payment failed or AI paused",
    help: "AI work needs credits and an active trial or plan. The trial lasts 14 days with 200 credits. When it ends, or a payment is not settled, AI pauses and nothing is deleted. The workspace owner chooses or changes a plan in Credits & billing. An owner or admin can also have paused AI spending with the “Safety switches” in Settings.",
    screens: ["billing", "settings"],
  },
  {
    id: "ai_failed",
    problem: "Something the AI was making failed or is stuck",
    help: "A failed job records a reason, and credits reserved for work that was not finished are released. Read the reason on the screen where it was started, or in Platform for owners and admins, then try again. If it fails again, contact the team.",
    screens: ["platform"],
  },
  {
    id: "invite",
    problem: "Inviting someone, or their invitation did not arrive",
    help: "No invitation email is sent. In Team & access press “Invite”, choose a role, then “Create invite link”, and send that link to the person yourself.",
    screens: ["team"],
  },
  {
    id: "email",
    problem: "Notification emails do not arrive",
    help: "The bell at the top of the screen holds every notification. Each person chooses what is emailed in Notifications. If the workspace status says the last email was not sent, email sending is not switched on yet: use the bell and tell the team.",
    screens: ["notifications"],
  },
  {
    id: "missing_screen",
    problem: "A screen or button is missing",
    help: "Access is set for each person, screen by screen. A screen set to None is hidden. An owner or admin changes it in Team & access.",
    screens: ["team"],
  },
  {
    id: "password",
    problem: "Forgotten password",
    help: "Use “Forgot password?” on the sign-in page, which sends a reset link. It can also be changed from Settings. To get in without it, use “Email me a code instead”.",
    screens: ["settings"],
  },
  {
    id: "cancel_refund",
    problem: "Cancelling a plan, or asking for a refund",
    help: "The workspace owner can cancel at any time in Credits & billing. The plan runs to the end of the period already paid for, then the workspace becomes read-only and nothing is deleted. Fees already paid are not refunded unless the law requires it. A charge made in error: contact the team with the workspace name, date and amount.",
    screens: ["billing"],
  },
  {
    id: "export_delete",
    problem: "Downloading or deleting the workspace's data",
    help: "In Your data an owner or admin presses “Prepare export”, then “Download” when the zip file is ready. It is kept for 7 days. Only the owner can delete the workspace, with “Delete this workspace”, and has 30 days to change their mind with “Cancel deletion”.",
    screens: ["data"],
  },
  {
    id: "no_alerts",
    problem: "A watch item in Trend Alerts never notifies anyone",
    help: "A new watch item has no alert rule. Open it and press “Add rule” under “Alert rules”.",
    screens: ["trend_alerts"],
  },
  {
    id: "sample_numbers",
    problem: "The Dashboard shows numbers that are not ours",
    help: "Until the first post is scheduled, parts of the Dashboard show sample data and are labelled that way.",
    screens: ["dashboard"],
  },
];

/** The knowledge sent with every question, cut to what this person can use. */
export function helpKnowledge(role: string, features: ScreenFeatures): string {
  const { groups, quickStart } = visibleManual(role, features);
  const screens = helpScreensFor(role, features);
  const open = new Set(screens.map((s) => s.id));
  const hidden = HELP_SCREENS.filter((s) => !open.has(s.id)).map((s) => s.label);

  const manual = groups
    .map((g) =>
      g.entries
        .map((e) => [`## ${e.label} (screen id: ${e.id === "signing_in" ? "none" : e.id})`, e.what, ...e.steps.map((s, i) => `${i + 1}. ${s}`), e.tip ? `Note: ${e.tip}` : ""].filter(Boolean).join("\n"))
        .join("\n\n"),
    )
    .join("\n\n");

  return [
    `ABOUT\n${HELP_COMPANY}`,
    `WORDS\n${MANUAL_WORDS.map((w) => `${w.term}: ${w.text}`).join("\n")}`,
    `ALWAYS TRUE\n${MANUAL_PROMISES.map((p) => `${p.title} ${p.text}`).join("\n")}`,
    `WHEN SOMEONE IS NEW, IN THIS ORDER\n${quickStart.map((s, i) => `${i + 1}. ${s.label}: ${s.text}`).join("\n")}`,
    `HOW EACH SCREEN WORKS\n${manual}`,
    `COMMON PROBLEMS\n${HELP_TOPICS.map((t) => `- ${t.problem}: ${t.help}`).join("\n")}`,
    `SCREEN IDS THIS PERSON CAN OPEN\n${screens.map((s) => `${s.id} = ${s.label}`).join("\n")}`,
    hidden.length ? `SCREENS THIS PERSON CANNOT OPEN (an owner or admin gives access)\n${hidden.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ------------------------------------------------------------------------------------------------------------------
// The person's own workspace, in words
// ------------------------------------------------------------------------------------------------------------------

export interface HelpStatusFacts {
  role: string;
  planName: string;
  trialEndsAt: string | null;
  paymentsSetUp: boolean;
  health: HealthFacts;
  channels: { platform: string; status: string }[];
  /** Recent things that failed, newest first. */
  failures: { at: string; what: string; why: string | null; screen: string }[];
}

/** Plain lines about the workspace, leaving out whatever belongs to a screen this person cannot open. */
export function describeHelpStatus(f: HelpStatusFacts, features: ScreenFeatures): string {
  const open = new Set(helpScreensFor(f.role, features).map((s) => s.id));
  const mayChannels = open.has("channels") || open.has("publishing");
  const lines: string[] = [`The person's role: ${f.role}.`, `Plan: ${f.planName}.`];
  if (f.trialEndsAt) lines.push(`Trial end date: ${f.trialEndsAt.slice(0, 10)}.`);
  if (!f.paymentsSetUp) lines.push("Buying a plan is not switched on yet: someone who wants to pay should contact the team.");

  for (const check of assessHealth(f.health)) {
    const screen = check.key === "ai" || check.key === "background" || check.key === "email" ? null : check.key === "messages" ? "leads" : check.key === "publishing" ? "publishing" : "channels";
    if (screen === "channels" ? !mayChannels : screen !== null && !open.has(screen)) continue;
    lines.push(`${check.label}: ${check.detail}`);
  }
  if (mayChannels) for (const c of f.channels) lines.push(`Channel ${c.platform}: ${c.status === "active" ? "connected" : "needs reconnecting"}.`);

  const failures = f.failures.filter((x) => open.has(x.screen)).slice(0, 8);
  if (failures.length) {
    lines.push("Recent failures, newest first:");
    for (const x of failures) lines.push(`- ${x.at.slice(0, 10)} ${x.what}: ${(x.why ?? "no reason recorded").replace(/\s+/g, " ").slice(0, 300)}`);
  }
  return lines.join("\n");
}

/** Which screen a failed background job belongs to. */
export function screenForJobKind(kind: string): string {
  const href = JOB_KIND_LABELS[kind]?.href;
  return HELP_SCREENS.find((s) => s.href === href)?.id ?? "dashboard";
}

// ------------------------------------------------------------------------------------------------------------------
// Questions offered before the person types, by the screen they are on
// ------------------------------------------------------------------------------------------------------------------

const STARTERS: readonly { path: string; questions: string[] }[] = [
  { path: "/publishing", questions: ["Why did my post fail?", "How do I schedule a post?"] },
  { path: "/calendar", questions: ["How do I move a scheduled post?", "Why did my post fail?"] },
  { path: "/settings/channels", questions: ["How do I connect Instagram?", "Why does a channel need reconnecting?"] },
  { path: "/settings/billing", questions: ["What are credits used for?", "What happens when my trial ends?"] },
  { path: "/settings/team", questions: ["How do I invite someone?", "What can each role do?"] },
  { path: "/create", questions: ["How do I make my first post?", "What does a post cost?"] },
  { path: "/studio", questions: ["How do I make my first post?", "Why did generating fail?"] },
  { path: "/carousel-studio", questions: ["How do I make a carousel?", "Is rendering free?"] },
  { path: "/video-studio", questions: ["How do I make a video?", "What does a video cost?"] },
  { path: "/review", questions: ["How do approvals work?", "Why can I not approve?"] },
  { path: "/clients", questions: ["What should I fill in here?", "How do I add a second brand?"] },
];

export function starterQuestions(pathname: string): string[] {
  return STARTERS.find((s) => pathname.startsWith(s.path))?.questions ?? ["How do I get started?", "Something is not working"];
}
