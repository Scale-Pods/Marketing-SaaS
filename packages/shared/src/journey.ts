/**
 * The journey through the app, from the business profile to results, and the one thing to do next. The Dashboard, the
 * bar on every journey screen and the "done" messages all ask here, so they never disagree. Pure rules, no database.
 */
import { canOpenScreen, type ScreenFeatures } from "./manual";
import type { PlanProgress } from "./plan";

export type JourneyStepId = "business" | "intelligence" | "trends" | "strategy" | "create" | "review" | "publish" | "results";

const JOURNEY: readonly { id: JourneyStepId; label: string; /** The first one this person can open is where the step leads. */ screens: readonly { screen: string; href: string }[] }[] = [
  { id: "business", label: "Business", screens: [{ screen: "business", href: "/clients" }] },
  { id: "intelligence", label: "Intelligence", screens: [{ screen: "intelligence", href: "/intelligence" }] },
  { id: "trends", label: "Trends", screens: [{ screen: "trends", href: "/trends" }] },
  { id: "strategy", label: "Strategy", screens: [{ screen: "strategy", href: "/strategy" }] },
  { id: "create", label: "Create", screens: [{ screen: "studio", href: "/studio" }, { screen: "carousel_studio", href: "/carousel-studio" }, { screen: "video_studio", href: "/video-studio" }] },
  { id: "review", label: "Review", screens: [{ screen: "review", href: "/review" }] },
  { id: "publish", label: "Publish", screens: [{ screen: "publishing", href: "/publishing" }, { screen: "calendar", href: "/calendar" }] },
  { id: "results", label: "Results", screens: [{ screen: "analytics", href: "/analytics" }] },
];

export interface JourneyFacts {
  hasBusinessProfile: boolean;
  /** Finished Intelligence reports. */
  reports: number;
  /** Trends found so far. */
  trends: number;
  /** What is being made right now, if anything. */
  making: "intelligence" | "trends" | "strategy" | "posts" | null;
  /** The newest finished plan nobody has approved, when it is newer than the approved one. */
  planToApprove: string | null;
  /** The same, when someone else has to approve it because this person made it. */
  planWaiting: string | null;
  /** The approved plan. */
  plan: PlanProgress | null;
  /** Posts that exist, in any state. */
  posts: number;
  /** Posts waiting for a decision that this person may make. */
  toDecide: number;
  /** This person's own finished posts that someone else has to approve and that were not sent for review. */
  toSend: number;
  /** Posts that may go out and have no date yet. */
  ready: number;
  /** The channel of each of those, where one was chosen. */
  readyFor: (string | null)[];
  /** Posts that were ever approved. */
  approved: number;
  /** Posts scheduled or published. */
  sent: number;
  /** Posts with results. */
  results: number;
  /** Working channel connections. */
  channels: number;
  /** Which platforms those are. */
  channelPlatforms: string[];
}

export interface NextStep {
  step: JourneyStepId;
  title: string;
  text: string;
  /** The button's words. */
  label: string;
  href: string;
}

const RANK: Record<string, number> = { none: 0, view: 1, edit: 2, full: 3 };
/** Whether this person may use a part of the app at this level. The server checks again wherever it matters. */
export const mayUse = (feature: string, level: "edit" | "full", role: string, features: ScreenFeatures): boolean =>
  role === "owner" || role === "admin" || (role !== "viewer" && (RANK[features.find((f) => f.feature === feature)?.level ?? "view"] ?? 0) >= RANK[level]!);

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The one thing to do next, or null when nothing needs this person. What is closest to going out comes first (approved
 * posts, then posts to decide on); after that the first part of the journey that is missing. If that part is not theirs
 * to do, nothing later is suggested: it would be built on nothing.
 */
export function nextStep(f: JourneyFacts, role: string, features: ScreenFeatures): NextStep | null {
  const may = (feature: string, level: "edit" | "full" = "edit") => mayUse(feature, level, role, features);
  const manager = role === "owner" || role === "admin";
  const connect: NextStep = { step: "publish", title: "Connect an account to publish", text: "Your posts need somewhere to go. It takes about a minute.", label: "Connect a channel", href: "/settings/channels" };

  if (f.ready > 0 && may("publishing")) {
    if (f.channels > 0) return { step: "publish", title: `${count(f.ready, "post is", "posts are")} ready to go out`, text: "Choose a day, or send it now.", label: "Schedule or post", href: "/publishing" };
    if (manager) return connect;
  }
  if (f.toDecide > 0 && may("review", "full")) {
    return { step: "review", title: `${count(f.toDecide, "post is", "posts are")} waiting for your decision`, text: "Approve it, or send it back with a note.", label: "Open Creative Review", href: "/review" };
  }

  if (f.toSend > 0 && may("review")) {
    return { step: "review", title: `${count(f.toSend, "finished post was", "finished posts were")} not sent for review`, text: "Someone has to approve it before it can go out.", label: "Send for review", href: "/review" };
  }

  if (!f.hasBusinessProfile) {
    return may("brand") ? { step: "business", title: "Tell us about your business", text: "Everything the AI writes starts from this. A few lines are enough.", label: "Fill in the profile", href: "/clients" } : null;
  }
  if (f.reports === 0) {
    if (f.making === "intelligence") return { step: "intelligence", title: "Your report is being made", text: "It takes a few minutes. You can leave the page.", label: "See how it is going", href: "/intelligence" };
    return may("strategy") ? { step: "intelligence", title: "See how your business looks from outside", text: "A report on your website, competitors and audience. It also finds the topics to search trends for.", label: "Get the report", href: "/intelligence" } : null;
  }
  if (f.trends === 0) {
    if (f.making === "trends") return { step: "trends", title: "Trends are being collected", text: "The strongest ones for your business appear first.", label: "See how it is going", href: "/trends" };
    return may("strategy") ? { step: "trends", title: "Find what people talk about now", text: "A scan searches for the topics in your report.", label: "Scan for trends", href: "/trends" } : null;
  }

  if (f.making === "strategy") return { step: "strategy", title: "Your plan is being written", text: "It takes a few minutes. You can leave the page.", label: "See how it is going", href: "/strategy" };
  if (!f.plan || f.plan.over) {
    if (!may("strategy")) return null;
    if (f.planWaiting) return { step: "strategy", title: "Your plan is waiting for approval", text: "You made it, so another owner or admin approves it.", label: "See the plan", href: `/strategy/${f.planWaiting}` };
    if (f.planToApprove) return { step: "strategy", title: "Your plan is ready to check", text: "Read it, change what you like, then approve it.", label: "Review the plan", href: `/strategy/${f.planToApprove}` };
    return f.plan
      ? { step: "strategy", title: "Your plan has finished", text: "Look at what worked, then make the next one.", label: "Plan what is next", href: "/strategy" }
      : { step: "strategy", title: "Turn your trends into a plan", text: "Pick the trends you like and get posts with dates for every channel.", label: "Create a strategy", href: "/strategy" };
  }

  if (f.making === "posts" && may("studio")) return { step: "create", title: "Your posts are being made", text: "You can leave the page. You are told when they are ready to check.", label: "See how it is going", href: `/strategy/${f.plan.id}` };
  if (f.plan.next && f.plan.left > 1 && may("studio", "full") && may("strategy")) {
    return { step: "create", title: `${f.plan.left} planned posts still to make`, text: "Make them all with one click, or one at a time.", label: "Make the posts", href: `/strategy/${f.plan.id}` };
  }
  if (f.plan.next && may("studio")) {
    return { step: "create", title: `${count(f.plan.left, "planned post", "planned posts")} still to make`, text: `Next in your plan: ${f.plan.next.title}`, label: f.plan.made ? "Make the next post" : "Make the first post", href: f.plan.next.href };
  }
  // Made ahead of time, by itself or by hand, while this one still runs.
  if (f.planToApprove && may("strategy")) {
    return { step: "strategy", title: "Your next plan is ready to check", text: "Everything in this one is made. Read the next, change what you like, then approve it.", label: "Review the plan", href: `/strategy/${f.planToApprove}` };
  }
  return f.channels === 0 && manager ? connect : null;
}

export interface JourneyStep {
  id: JourneyStepId;
  label: string;
  href: string;
  done: boolean;
}

/** The steps this person can open. `facts` is null while they are being read: then nothing is ticked. */
export function journeySteps(facts: JourneyFacts | null, role: string, features: ScreenFeatures): JourneyStep[] {
  const done: Record<JourneyStepId, boolean> = {
    business: Boolean(facts?.hasBusinessProfile),
    intelligence: Boolean(facts?.reports),
    trends: Boolean(facts?.trends),
    strategy: Boolean(facts?.plan),
    create: Boolean(facts?.posts),
    review: Boolean(facts?.approved),
    publish: Boolean(facts?.sent),
    results: Boolean(facts?.results),
  };
  return JOURNEY.flatMap((s) => {
    const screen = s.screens.find((x) => canOpenScreen(x.screen, role, features));
    return screen ? [{ id: s.id, label: s.label, href: screen.href, done: done[s.id] }] : [];
  });
}
