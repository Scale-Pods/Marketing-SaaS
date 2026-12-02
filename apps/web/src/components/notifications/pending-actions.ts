export type PendingActionResult<T = Record<string, never>> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string } };

export interface NotificationPref {
  type: string;
  inApp: boolean;
  email: boolean;
}

export async function markRead(
  _notificationId: string,
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function markAllRead(): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}

export async function saveNotificationPrefs(
  _prefs: NotificationPref[],
): Promise<PendingActionResult> {
  return { ok: false, error: { message: "Not connected yet" } };
}
