/**
 * What the Team & access screen says each level allows. The levels are enforced by the server and the database; this is
 * their description, so it must match them. A screen offers only the levels that change something.
 */
export type AccessLevelName = "none" | "view" | "edit" | "full";

export interface FeatureAccessDef {
  key: string;
  label: string;
  group: string;
  /** What each level above "none" allows, for the levels that mean something here. */
  levels: { view: string; edit?: string; full?: string };
}

export const ACCESS_FEATURES: readonly FeatureAccessDef[] = [
  { key: "brand", group: "Marketing strategy", label: "Business", levels: { view: "See business profiles", edit: "Edit profiles and competitors" } },
  { key: "intelligence", group: "Marketing strategy", label: "Intelligence", levels: { view: "Read reports (running one needs Edit on Strategy)" } },
  { key: "trends", group: "Marketing strategy", label: "Trends", levels: { view: "See trends (running a scan needs Edit on Strategy)" } },
  { key: "trend_alerts", group: "Marketing strategy", label: "Trend Alerts", levels: { view: "See watches and alerts", edit: "Create watches and run checks (uses credits)" } },
  { key: "strategy", group: "Marketing strategy", label: "Strategy", levels: { view: "Read strategies", edit: "Edit, and run strategies, scans and reports (uses credits)" } },

  { key: "studio", group: "Content generation", label: "AI Studio", levels: { view: "See what was made", edit: "Edit and save drafts", full: "Generate (uses credits)" } },
  { key: "carousel_studio", group: "Content generation", label: "Carousel Studio", levels: { view: "See what was made", edit: "Edit slides and save", full: "Generate and render (uses credits)" } },
  { key: "video_studio", group: "Content generation", label: "Video Studio", levels: { view: "See what was made", edit: "Edit scripts and save", full: "Generate (uses credits)" } },
  { key: "review", group: "Content generation", label: "Creative Review", levels: { view: "See the queue and comment", full: "Approve and send back" } },

  { key: "calendar", group: "Publishing engine", label: "Calendar", levels: { view: "See the schedule (moving posts needs Edit on Publishing)" } },
  { key: "publishing", group: "Publishing engine", label: "Publishing", levels: { view: "See posts", edit: "Write, schedule and post", full: "Also connect channels (owners and admins only)" } },
  { key: "blog", group: "Publishing engine", label: "Blog", levels: { view: "Read posts", edit: "Write, edit and publish", full: "Also draft with AI (uses credits) and connect websites" } },

  { key: "board", group: "Team", label: "Board", levels: { view: "See the board", edit: "Create tasks and work on your own", full: "Assign to others and delete" } },
  { key: "team", group: "Team", label: "Team & access", levels: { view: "See who is in the workspace", edit: "Invite and manage people (owners and admins only)" } },

  { key: "analytics", group: "Insight", label: "Analytics", levels: { view: "See results", edit: "Refresh numbers and get AI advice (uses credits)" } },
  { key: "leads", group: "Insight", label: "Leads and Automations", levels: { view: "See commenters and automations", edit: "Set up automations, sync and retry messages" } },
];

export const ACCESS_GROUPS: readonly string[] = [...new Set(ACCESS_FEATURES.map((f) => f.group))];

const RANK: Record<AccessLevelName, number> = { none: 0, view: 1, edit: 2, full: 3 };

/** The levels a screen offers, lowest first. */
export function offeredLevels(feature: FeatureAccessDef): AccessLevelName[] {
  return ["none", "view", ...(feature.levels.edit ? (["edit"] as const) : []), ...(feature.levels.full ? (["full"] as const) : [])];
}

/** The offered level that does what the stored one does: a "full" on a screen that stops at "view" is shown as view. */
export function shownLevel(stored: AccessLevelName, feature: FeatureAccessDef): AccessLevelName {
  return offeredLevels(feature).filter((l) => RANK[l] <= RANK[stored]).at(-1) ?? "none";
}

/** What the database gives a person with no stored level for a feature (private.feature_level). */
export function fallbackLevel(role: string): AccessLevelName {
  if (role === "owner" || role === "admin") return "full";
  if (role === "editor") return "edit";
  return role === "reviewer" || role === "viewer" ? "view" : "none";
}

/** What a person starts with in this role (mirrors accept_invitation): a reviewer may also approve. */
export function roleDefault(role: string, key: string): AccessLevelName {
  return role === "reviewer" && key === "review" ? "full" : fallbackLevel(role);
}

/** Has anyone changed this person's access away from what their role gives? */
export function isCustomised(role: string, stored: Readonly<Record<string, AccessLevelName>>): boolean {
  return ACCESS_FEATURES.some((f) => {
    const mine = stored[f.key] ?? fallbackLevel(role);
    return shownLevel(mine, f) !== shownLevel(roleDefault(role, f.key), f);
  });
}

export type RoleLevels = Record<string, AccessLevelName>;

const look = (...keys: string[]): RoleLevels => Object.fromEntries(keys.map((k) => [k, "view"]));

/** Ready-made custom roles to start from. A screen a role does not name is closed to it. */
export const ROLE_TEMPLATES: readonly { name: string; description: string; levels: RoleLevels }[] = [
  {
    name: "Writer",
    description: "Writes posts and blogs, and works on their own tasks.",
    levels: { ...look("brand", "trends", "strategy", "calendar", "review", "publishing"), studio: "full", carousel_studio: "edit", blog: "edit", board: "edit" },
  },
  {
    name: "Designer",
    description: "Makes pictures, carousels and video, and works on their own tasks.",
    levels: { ...look("brand", "calendar", "review"), studio: "full", carousel_studio: "full", video_studio: "full", board: "edit" },
  },
  {
    name: "Content lead",
    description: "Runs the content: edits, approves, schedules and hands out tasks.",
    levels: {
      ...look("intelligence", "trends", "calendar", "analytics", "team"),
      brand: "edit", trend_alerts: "edit", strategy: "edit", studio: "full", carousel_studio: "full", video_studio: "full",
      review: "full", publishing: "edit", blog: "full", board: "full",
    },
  },
  {
    name: "Task manager",
    description: "Assigns work and follows it through, without changing content.",
    levels: { ...look("brand", "calendar", "publishing", "review", "analytics", "team", "strategy"), board: "full" },
  },
  {
    name: "Approver",
    description: "Approves or sends back, and can see the rest.",
    levels: { ...look("brand", "strategy", "studio", "carousel_studio", "video_studio", "calendar", "publishing", "blog", "analytics"), review: "full", board: "edit" },
  },
  {
    name: "Client guest",
    description: "Looks at the queue, the calendar and the results, and comments.",
    levels: look("review", "calendar", "analytics"),
  },
];

const DOES: readonly { say: string; keys: string[]; min: AccessLevelName }[] = [
  { say: "create content", keys: ["studio", "carousel_studio", "video_studio", "blog"], min: "edit" },
  { say: "approve posts", keys: ["review"], min: "full" },
  { say: "schedule and publish", keys: ["publishing"], min: "edit" },
  { say: "create and assign tasks", keys: ["board"], min: "full" },
  { say: "work on their own tasks", keys: ["board"], min: "edit" },
  { say: "set up strategy", keys: ["brand", "strategy", "trend_alerts"], min: "edit" },
];

/** Has anyone changed this person's access away from what their custom role gives? Mirrors private.apply_role_levels. */
export function differsFromRole(levels: Readonly<Record<string, AccessLevelName | undefined>>, stored: Readonly<Record<string, AccessLevelName>>): boolean {
  return ACCESS_FEATURES.some((f) => shownLevel(stored[f.key] ?? "none", f) !== shownLevel(levels[f.key] ?? "none", f));
}

/** One line saying what someone with these levels can do. */
export function roleSummary(levels: Readonly<Record<string, AccessLevelName | undefined>>): string {
  const at = (key: string) => RANK[levels[key] ?? "none"];
  let does = DOES.filter((d) => d.keys.some((k) => at(k) >= RANK[d.min])).map((d) => d.say);
  if (does.includes("create and assign tasks")) does = does.filter((d) => d !== "work on their own tasks");
  if (does.length) return `Can ${does.join(", ")}.`;
  return ACCESS_FEATURES.some((f) => at(f.key) > 0) ? "Can look and comment, but not change anything." : "Cannot open any screen yet.";
}
