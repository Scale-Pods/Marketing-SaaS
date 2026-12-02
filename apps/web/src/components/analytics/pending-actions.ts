export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export async function refreshAnalytics(
  _brandId: string,
  _range: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function generateInsights(
  _brandId: string,
  _range: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
