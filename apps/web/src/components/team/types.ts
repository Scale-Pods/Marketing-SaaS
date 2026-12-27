import type { AccessLevelName } from "@growth-os/shared";

export interface CustomRole {
  id: string;
  name: string;
  description: string;
  levels: Record<string, AccessLevelName>;
}

export interface ApprovalStep {
  name: string;
  kind: "anyone" | "role" | "custom_role" | "team" | "user";
  value: string | null;
}

export interface TeamGroup {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
}

export interface TeamMember {
  userId: string;
  role: string;
  /** The custom role they have, if any. `role` is then the built-in role underneath it. */
  customRoleId: string | null;
  status: string;
  name: string;
  email: string;
  isYou: boolean;
  /** Only filled for owners and admins. */
  lastActiveAt: string | null;
  creditCap: number | null;
  spentThisMonth: number;
  levels: Record<string, AccessLevelName>;
}
