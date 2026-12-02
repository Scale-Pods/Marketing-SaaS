export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export async function buyCredits(
  _packId: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function changePlan(
  _planId: string,
  _interval: "monthly" | "yearly",
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function cancelPlan(): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function openPaymentPortal(): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
