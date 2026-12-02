export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export async function sendFeedback(_input: {
  email?: string;
  message: string;
}): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
