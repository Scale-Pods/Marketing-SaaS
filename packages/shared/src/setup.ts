/** Setting up a new workspace: its address, the website typed in, and the getting-started list on the Dashboard. */
import { canOpenScreen, type ScreenFeatures } from "./manual";

/**
 * The workspace's short name, made from its name so nobody has to think of one. `suffix` is added when the first try is
 * taken or reserved. Always 3 to 48 characters of a-z, 0-9 and single hyphens, which is what the database accepts.
 */
export function workspaceSlug(name: string, suffix = ""): string {
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const tail = clean(suffix);
  let base = clean(name.normalize("NFKD").replace(/\p{M}/gu, "")).slice(0, 48 - (tail ? tail.length + 1 : 0)).replace(/-+$/, "");
  if (base.length < 3) base = base ? `${base}-workspace` : "workspace";
  return tail ? `${base}-${tail}` : base;
}

/** What people type ("acme.com") as a full web address. null when empty, undefined when it is not an address. */
export function normalizeWebsite(input: string): string | null | undefined {
  const s = input.trim();
  if (!s) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !/^[^.\s]+(\.[^.\s]+)+$/.test(url.hostname) || url.username || url.password) return undefined;
    return url.toString().replace(/\/$/, "").slice(0, 500);
  } catch {
    return undefined;
  }
}

export interface SetupFacts {
  hasBusinessProfile: boolean;
  channels: number;
  reports: number;
  approvedPlans: number;
  posts: number;
  /** What was answered when the workspace was made; null for one made before it was asked. */
  teamSize?: string | null;
  people?: number;
}

export interface SetupStep {
  id: string;
  title: string;
  hint: string;
  href: string;
  done: boolean;
}

const STEPS: readonly (Omit<SetupStep, "done"> & { screen: string; done: (f: SetupFacts) => boolean })[] = [
  { id: "business", screen: "business", title: "Tell us about your business", hint: "Everything the AI writes starts from this.", href: "/clients", done: (f) => f.hasBusinessProfile },
  { id: "channels", screen: "channels", title: "Connect a channel", hint: "So you can publish from here.", href: "/settings/channels", done: (f) => f.channels > 0 },
  { id: "intelligence", screen: "intelligence", title: "Get your first report", hint: "What your website, competitors and audience show.", href: "/intelligence", done: (f) => f.reports > 0 },
  { id: "strategy", screen: "strategy", title: "Approve a plan", hint: "What to post, where and when.", href: "/strategy", done: (f) => f.approvedPlans > 0 },
  { id: "studio", screen: "studio", title: "Make your first post", hint: "Picture and words together.", href: "/studio", done: (f) => f.posts > 0 },
  { id: "team", screen: "team", title: "Invite your team", hint: "Give each person a role.", href: "/settings/team", done: (f) => (f.people ?? 1) > 1 },
];

/** Only the steps this person can actually do. */
export function setupSteps(facts: SetupFacts, role: string, features: ScreenFeatures): SetupStep[] {
  if (role === "viewer") return [];
  // Inviting is for owners and admins of a workspace that said it is a team.
  const invites = Boolean(facts.teamSize && facts.teamSize !== "solo") && (role === "owner" || role === "admin");
  return STEPS.filter((s) => (s.id === "team" ? invites : true) && canOpenScreen(s.screen, role, features)).map(({ id, title, hint, href, done }) => ({ id, title, hint, href, done: done(facts) }));
}
