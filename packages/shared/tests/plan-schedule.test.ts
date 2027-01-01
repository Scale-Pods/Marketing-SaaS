import assert from "node:assert/strict";
import { plannedSlots, plannedSlotsIn, type SchedulablePost } from "../src/plan-schedule";

const now = new Date(2027, 0, 5, 9, 0);
const channels = [
  { id: "li", brandId: "b", platform: "linkedin", status: "active" },
  { id: "x", brandId: "b", platform: "x", status: "expired" },
  { id: "other", brandId: "b2", platform: "linkedin", status: "active" },
];
const post = (over: Partial<SchedulablePost> = {}): SchedulablePost => ({ id: "p", brandId: "b", platform: "linkedin", caption: "Hello", kinds: ["image"], day: "2027-01-08", ...over });
const slots = (...posts: SchedulablePost[]) => plannedSlots(posts, channels, now);

assert.deepEqual(slots(post()), [{ id: "p", brandId: "b", channelIds: ["li"], when: new Date(2027, 0, 8, 10, 0) }]);
assert.deepEqual(slots(post({ brandId: "b2" }))[0]!.channelIds, ["other"], "only the brand's own channels");
assert.equal(slots(post({ day: null })).length, 0);
assert.equal(slots(post({ day: "2027-01-04" })).length, 0, "a day that has passed is not used");
assert.equal(slots(post({ platform: "x" })).length, 0, "a channel that must be reconnected is not used");
assert.equal(slots(post({ platform: "facebook" })).length, 0);
assert.equal(slots(post({ caption: "x".repeat(4000) })).length, 0, "what the channel would refuse is left out");
assert.deepEqual(slots(post({ id: "c", day: "2027-01-09" }), post({ id: "a" }), post({ id: "b" })).map((s) => [s.id, s.when.getDate(), s.when.getHours()]), [["a", 8, 10], ["b", 8, 12], ["c", 9, 10]]);
assert.equal(plannedSlots([post({ day: "2027-01-05" }), post({ day: "2027-01-05" })], channels, new Date(2027, 0, 5, 22, 0)).length, 1, "nothing is pushed into the next day");

// worked out on a server, for someone elsewhere: 10:00 on their clock
const inZone = (zone: string, day: string, at: string) => plannedSlotsIn(zone, [post({ day })], channels, new Date(at))[0]?.when.toISOString();
assert.equal(inZone("Asia/Kolkata", "2027-01-08", "2027-01-05T00:00:00Z"), "2027-01-08T04:30:00.000Z");
assert.equal(inZone("America/New_York", "2027-01-08", "2027-01-05T00:00:00Z"), "2027-01-08T15:00:00.000Z");
assert.equal(inZone("America/New_York", "2027-07-08", "2027-07-05T00:00:00Z"), "2027-07-08T14:00:00.000Z", "summer time");
assert.equal(inZone("Asia/Kolkata", "2027-01-05", "2027-01-05T20:00:00Z"), undefined, "their day is over, though the server's is not");
assert.equal(inZone("Asia/Kolkata", "2027-01-06", "2027-01-05T20:00:00Z"), "2027-01-06T04:30:00.000Z");

console.log("plan schedule rules OK");
