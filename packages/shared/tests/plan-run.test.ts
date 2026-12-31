import assert from "node:assert/strict";
import { planRunCovered, planRunDay, planRunLabel, planRunPicks, planRunPostCredits, planRunWords, type PlanRunPost } from "../src/plan-run";
import type { PlanPostState } from "../src/plan";

const today = "2027-01-05";
const post = (id: string, over: Partial<PlanRunPost> = {}): PlanRunPost => ({ id, title: id, content_type: "post", platform: "instagram", scheduled_date: "2027-01-06", ...over });
const run = (posts: PlanRunPost[], over: Partial<Parameters<typeof planRunPicks>[1]> = {}, states: Record<string, PlanPostState> = {}) => planRunPicks(posts, { today, stateOf: (id) => states[id] ?? "to_make", ...over });

// ---- made a week ahead, never in the past ----
assert.equal(planRunDay("2027-01-06", today), today);
assert.equal(planRunDay("2027-01-12", today), today, "seven days ahead is now");
assert.equal(planRunDay("2027-01-13", today), "2027-01-06");
assert.equal(planRunDay("2027-02-01", today), "2027-01-25");
for (const none of [null, undefined]) assert.equal(planRunDay(none, today), today);

// ---- only what nobody has started and can still go out ----
const all = run(
  [post("a"), post("begun"), post("made"), post("late", { scheduled_date: "2027-01-04" }), post("odd", { platform: "Threads" }), post("mine"), post("any", { scheduled_date: null })],
  { taken: new Set(["mine"]) },
  { begun: "started", made: "ready", late: "missed" },
);
assert.deepEqual(all.picks.map((p) => p.id), ["a", "any"]);
assert.deepEqual(all.skipped.map((s) => s.id), ["odd"], "posts someone began or that are done are not a problem to report");

// ---- each in the right studio, in a shape its platform takes ----
const kinds = run([post("p", { platform: "X" }), post("c", { content_type: "carousel", platform: "LinkedIn" }), post("v", { content_type: "short video" }), post("y", { platform: "YouTube", content_type: "carousel" })]).picks;
assert.deepEqual(kinds.map((p) => [p.id, p.kind, p.platform, p.aspectRatio]), [["p", "picture", "x", "16:9"], ["c", "carousel", "linkedin", "4:5"], ["v", "video", "instagram", "4:5"], ["y", "video", "youtube", "4:5"]]);
const limited = run([post("p"), post("v", { content_type: "video" })], { mayUse: (s) => s !== "video_studio" });
assert.deepEqual(limited.picks.map((p) => p.id), ["p"]);
assert.match(limited.skipped[0]!.reason, /Video Studio/);

// ---- in the order they are made, and never without end ----
assert.deepEqual(run([post("later", { scheduled_date: "2027-01-30" }), post("soon")]).picks.map((p) => [p.id, p.makeOn]), [["soon", today], ["later", "2027-01-23"]]);
const many = run(Array.from({ length: 70 }, (_, i) => post(`n${i}`)));
assert.deepEqual([many.picks.length, many.skipped.length], [60, 10]);

// ---- trying again takes exactly the named posts ----
assert.deepEqual(run([post("a"), post("b")], { retry: new Set(["b"]) }, { b: "started" }).picks.map((p) => p.id), ["b"], "half made still counts as failed");
assert.match(run([post("b", { scheduled_date: "2027-01-01" })], { retry: new Set(["b"]) }).skipped[0]!.reason, /day has passed/);

// ---- the price ----
const cost = kinds.map((p) => planRunPostCredits(p, (r) => (r === "16:9" ? 6 : 99)));
assert.deepEqual(cost, [7, 1, 1, 1], "slides are drawn by the app: no picture is paid for");
assert.deepEqual([planRunCovered(cost, 100), planRunCovered(cost, 10), planRunCovered(cost, 9), planRunCovered(cost, 7), planRunCovered(cost, 6), planRunCovered([], 0)], [4, 4, 3, 1, 0, 0]);
assert.equal(planRunWords(kinds), "1 picture post, 1 carousel and 2 short videos");
assert.equal(planRunWords(kinds.slice(0, 1)), "1 picture post");
assert.equal(planRunWords([]), "");

// ---- what a card says ----
const row = { state: "waiting" as const, make_on: today };
assert.equal(planRunLabel(row, "running", today)?.label, "In line");
assert.equal(planRunLabel({ ...row, make_on: "2027-01-23" }, "running", today)?.day, "2027-01-23");
assert.equal(planRunLabel(row, "stopped", today), null, "after a stop, a post that was not begun is simply to make");
assert.deepEqual(planRunLabel({ ...row, state: "making" }, "running", today), { label: "Being made", note: null, day: null, busy: true });
assert.equal(planRunLabel({ ...row, state: "making" }, "stopped", today)?.busy, false);
assert.equal(planRunLabel({ ...row, state: "failed", error_message: "No picture came back." }, "done", today)?.note, "No picture came back.");
assert.equal(planRunLabel({ ...row, state: "done" }, "running", today), null);

console.log("plan run rules OK");
