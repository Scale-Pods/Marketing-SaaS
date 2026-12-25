/**
 * What the screens offer for a post. The database decides what is really allowed (`private.guard_scheduled_post`);
 * this keeps buttons that could only fail off the screen.
 */
export interface PostActions {
  retry: boolean;
  /** Give it a date and time, or a new one. */
  reschedule: boolean;
  postNow: boolean;
  /** "schedule": take it off the schedule. "post": cancel a draft. */
  cancel: "schedule" | "post" | null;
}

export function postActions(status: string, canManage: boolean): PostActions {
  const waiting = canManage && ["draft", "scheduled", "canceled", "failed"].includes(status);
  return {
    retry: waiting && status === "failed",
    reschedule: waiting,
    postNow: waiting && status !== "failed",
    cancel: !waiting ? null : status === "scheduled" ? "schedule" : status === "draft" ? "post" : null,
  };
}

/**
 * The channel ticked when a ready post is opened: one channel of the platform it was written for. When there is no
 * such channel, or no platform and a choice to make, nothing is ticked: posting is public, so the person picks.
 */
export function preselectedChannels(accounts: { id: string; platform: string; status: string }[], platform: string | null): string[] {
  const active = accounts.filter((a) => a.status === "active");
  if (!platform) return active.length === 1 ? [active[0]!.id] : [];
  const match = active.find((a) => a.platform === platform) ?? active.find((a) => a.platform.startsWith(`${platform}_`));
  return match ? [match.id] : [];
}
