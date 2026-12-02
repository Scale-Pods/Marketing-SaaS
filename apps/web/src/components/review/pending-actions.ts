export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export async function approveContent(
  _ids: string[],
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function sendBackContent(
  _ids: string[],
  _note?: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function reviseWithAi(
  _contentItemId: string,
  _note: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function addComment(
  _contentItemId: string,
  _body: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
