/** Putting finished posts on the schedule for the days their plan gave them. Pure rules, no database. */
import { localDayKey, suggestedTime } from "./calendar";
import { preselectedChannels } from "./post-actions";
import { validatePostContent, type MediaKindKey, type PlatformKey } from "./publishing";

export interface SchedulablePost {
  id: string;
  brandId: string;
  platform: string | null;
  caption: string;
  kinds: MediaKindKey[];
  /** The planned day, YYYY-MM-DD. */
  day: string | null;
}

export interface PlannedSlot {
  id: string;
  brandId: string;
  channelIds: string[];
  when: Date;
}

const HOURS_APART = 2;

/**
 * Which posts can go out on their planned day, where and when, the soonest first. Left out: posts without a day or whose day has passed,
 * posts with no working channel, and posts the channel would refuse. Posts for one channel on one day are two hours apart.
 */
export function plannedSlots(posts: readonly SchedulablePost[], channels: readonly { id: string; brandId: string; platform: string; status: string }[], now: Date): PlannedSlot[] {
  const taken = new Map<string, number>();
  const slots = posts.flatMap((post) => {
    const first = post.day ? suggestedTime(post.day, now) : null;
    const channelIds = preselectedChannels(channels.filter((c) => c.brandId === post.brandId), post.platform);
    if (!first || channelIds.length === 0) return [];
    if (!channelIds.every((id) => validatePostContent(channels.find((c) => c.id === id)!.platform as PlatformKey, post.caption, post.kinds).ok)) return [];
    const spot = `${post.day}:${channelIds.join()}`;
    const before = taken.get(spot) ?? 0;
    const when = new Date(first.getTime() + before * HOURS_APART * 3_600_000);
    if (localDayKey(when) !== post.day) return [];
    taken.set(spot, before + 1);
    return [{ id: post.id, brandId: post.brandId, channelIds, when }];
  });
  return slots.sort((a, b) => a.when.getTime() - b.when.getTime());
}
