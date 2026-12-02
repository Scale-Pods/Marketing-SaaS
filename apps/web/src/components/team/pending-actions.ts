export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export type FeatureLevelOption = "none" | "view" | "edit" | "full";

export async function setFeatureLevel(
  _userId: string,
  _feature: string,
  _level: FeatureLevelOption,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function setMemberCreditCap(
  _userId: string,
  _monthlyCap: number | null,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
