export const ROLES = ["admin", "editor", "reviewer", "viewer"] as const;

export const ROLE_INFO: Record<string, { label: string; what: string }> = {
  owner: { label: "Owner", what: "Everything, including billing and handing the workspace to someone else." },
  admin: { label: "Admin", what: "Manages people, channels and settings. Full access to every screen." },
  editor: { label: "Editor", what: "Writes, edits and schedules. Cannot generate in the studios unless you give Full." },
  reviewer: { label: "Reviewer", what: "Sees everything, and approves or sends back in Creative Review." },
  viewer: { label: "Viewer", what: "Can look, not change." },
};

export const STATUS_INFO: Record<string, { label: string; tone: "green" | "orange" | "blue"; hint: string }> = {
  active: { label: "Active", tone: "green", hint: "Can sign in and use this workspace." },
  invited: { label: "Invited", tone: "blue", hint: "Has not joined yet." },
  suspended: { label: "Suspended", tone: "orange", hint: "Blocked from this workspace. Their work and settings are kept." },
};

export const initials = (name: string, email: string) =>
  (name || email || "?")
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";
