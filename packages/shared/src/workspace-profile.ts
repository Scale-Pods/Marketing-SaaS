/** Who a workspace is for, asked once when it is made. The values are the ones the database accepts. */

export const TEAM_SIZES = [
  { value: "solo", label: "Just me" },
  { value: "2_5", label: "2 to 5" },
  { value: "6_10", label: "6 to 10" },
  { value: "11_50", label: "11 to 50" },
  { value: "50_plus", label: "More than 50" },
] as const;

export const ORG_KINDS = [
  { value: "business", label: "A business marketing itself" },
  { value: "agency", label: "An agency working for clients" },
  { value: "creator", label: "A creator or freelancer" },
  { value: "other", label: "Something else" },
] as const;

export type TeamSize = (typeof TEAM_SIZES)[number]["value"];
export type OrgKind = (typeof ORG_KINDS)[number]["value"];

export const isTeamSize = (v: unknown): v is TeamSize => TEAM_SIZES.some((s) => s.value === v);
export const isOrgKind = (v: unknown): v is OrgKind => ORG_KINDS.some((k) => k.value === v);

/**
 * What to tell a team about seats. The numbers are the plans' seat limits (plan_limits): trial 5, Pro 5, Agency 15,
 * Enterprise unlimited. Nothing for one person or when the question was not answered.
 */
export function planAdvice(size: string | null | undefined): { plan: "pro" | "agency" | "enterprise"; text: string } | null {
  switch (size) {
    case "2_5":
      return { plan: "pro", text: "The free trial has 5 seats, and the Pro plan keeps 5." };
    case "6_10":
      return { plan: "agency", text: "The free trial has 5 seats. For your whole team, the Agency plan has 15." };
    case "11_50":
      return { plan: "agency", text: "The free trial has 5 seats. The Agency plan has 15; above that, ask us about Enterprise." };
    case "50_plus":
      return { plan: "enterprise", text: "The free trial has 5 seats. For a team your size, ask us about Enterprise." };
    default:
      return null;
  }
}
