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
