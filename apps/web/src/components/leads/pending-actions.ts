export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export interface AutomationInput {
  brandId: string;
  postId: string;
  keywords: string[];
  closeMatches: boolean;
  dmMessage: string;
  linkOrFile?: string;
  followGate: boolean;
  publicReply?: string;
}

export async function saveAutomation(
  _input: AutomationInput,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function toggleAutomation(
  _id: string,
  _enabled: boolean,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function syncComments(
  _brandId: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function retryLead(
  _leadId: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function exportLeads(
  _brandId: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
