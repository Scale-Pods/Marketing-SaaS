import type { AccessLevelName } from "@growth-os/shared";

export interface TeamMember {
  userId: string;
  role: string;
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
