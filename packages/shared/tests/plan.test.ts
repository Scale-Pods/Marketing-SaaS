import assert from "node:assert/strict";
import { hasScreen } from "./screens";
import { PLAN_POST_LABEL, planPostView, planProgress, plannedPostHref, startedPostHref, studioFor, withoutChannel, type PlanWork } from "../src/plan";

const path = (href: string) => href.split("?")[0]!;

// ---- a planned post opens where it is made ----
assert.equal(studioFor("Carousel"), "carousel");
assert.equal(studioFor("Short video"), "video");
assert.equal(studioFor("Instagram Reel"), "video");
assert.equal(studioFor("Video carousel"), "carousel");
for (const t of ["Single image", "Text post", "", null, undefined]) assert.equal(studioFor(t), "picture");
assert.equal(plannedPostHref("a", "Carousel"), "/create?planned=a");
assert.equal(plannedPostHref("a", "Short video"), "/video-studio?planned=a");
assert.equal(plannedPostHref("a", "Short video", (s) => s !== "video_studio"), "/create?planned=a");
for (const s of ["picture", "carousel", "video"] as const) assert.ok(hasScreen(path(startedPostHref(s, "j"))));

// ---- where a planned post stands comes from the real post ----
const today = "2027-01-05";
const post = { id: "a", title: "A post", content_type: "Carousel", scheduled_date: "2027-01-09" };
const saved = (...statuses: string[]): PlanWork => ({ posts: statuses.map((status, i) => ({ id: `i${i}`, status, created_at: `2027-01-0${i + 1}` })), started: [] });
const state = (work?: PlanWork, p = post) => planPostView(p, work, today).state;
assert.equal(state(), "to_make");
assert.equal(state(undefined, { ...post, scheduled_date: "2027-01-04" }), "missed");
assert.equal(state(undefined, { ...post, scheduled_date: today }), "to_make", "today is not too late");
for (const [status, want] of [["draft", "ready"], ["ready", "ready"], ["rejected", "sent_back"], ["in_review", "in_review"], ["approved", "approved"], ["scheduled", "scheduled"], ["published", "published"]] as const) {
  assert.equal(state(saved(status)), want);
  assert.ok(PLAN_POST_LABEL[want]);
}
assert.equal(state(saved("published"), { ...post, scheduled_date: "2027-01-01" }), "published", "a past day does not undo a post");
assert.deepEqual(planPostView(post, saved("approved", "ready"), today), { state: "approved", itemId: "i0", href: "/review?item=i0" }, "the furthest post speaks for the plan");
assert.equal(planPostView(post, saved("ready", "ready"), today).itemId, "i1", "of two alike, the newest");
assert.equal(state(saved("archived")), "to_make", "an archived post is as good as none");
const begun: PlanWork = { posts: [], started: [{ studio: "carousel", id: "c1", created_at: "2027-01-01" }, { studio: "video", id: "v1", created_at: "2027-01-02" }] };
assert.deepEqual(planPostView(post, begun, today), { state: "started", itemId: null, href: "/video-studio?job=v1" });
assert.equal(planPostView(post, { ...saved("ready"), started: begun.started }, today).state, "ready", "a second attempt does not hide a finished post");
assert.ok(hasScreen(path(planPostView(post, saved("ready"), today).href)));

// ---- how far a plan is ----
const posts = [
  { id: "past", title: "Past", content_type: "Single image", scheduled_date: "2027-01-01" },
  { id: "later", title: "Later", content_type: "Carousel", scheduled_date: "2027-01-09" },
  { id: "any", title: "Any day", content_type: "Text post", scheduled_date: null },
  { id: "today", title: "Today", content_type: "Short video", scheduled_date: today },
];
const at = (day: string, work: [string, PlanWork][] = []) => planProgress({ id: "p", posts }, new Map(work), day);
assert.deepEqual(at(today), { id: "p", planned: 4, made: 0, left: 3, missed: 1, leftFor: [null, null, null], next: { title: "Today", href: "/video-studio?planned=today" }, over: false });
assert.equal(at(today, [["today", saved("ready")]]).next?.title, "Later");
assert.equal(at(today, [["today", saved("ready")]]).made, 1);
assert.equal(at(today, [["today", begun]]).next?.href, "/video-studio?job=v1", "a post already begun is carried on, not made twice");
assert.equal(at(today, [["today", begun]]).made, 0);
const auto = planProgress({ id: "p", posts }, new Map([["today", begun]]), today, undefined, new Set(["today", "any"]));
assert.deepEqual([auto.left, auto.next?.title], [1, "Later"], "what the app is making is not asked of anyone");
assert.equal(at("2027-02-01").over, false, "a post for any day keeps a plan open");
const dated = planProgress({ id: "p", posts: posts.filter((p) => p.scheduled_date) }, new Map(), "2027-02-01");
assert.ok(dated.over && dated.left === 0 && dated.next === null);
assert.equal(planProgress({ id: "p", posts: [] }, new Map(), today).over, false);

// ---- a passed day with no finished post is said, not left out of the sum ----
assert.equal(at(today, [["past", begun]]).missed, 1, "begun is not finished");
assert.equal(at(today, [["past", saved("published")]]).missed, 0);
assert.equal(planProgress({ id: "p", posts }, new Map(), today, undefined, new Set(["past"])).missed, 0, "the app is still making it");
for (const p of [at(today), at(today, [["today", saved("ready")]]), at("2027-02-01")]) assert.equal(p.made + p.left + p.missed, p.planned, "every planned post is counted once");

// ---- posts with nowhere to go ----
const on = ["LinkedIn", "Instagram", "YouTube", "LinkedIn", "X", "Facebook", null, "Newsletter"];
assert.deepEqual(withoutChannel(on, ["x", "youtube"]), [{ channel: "LinkedIn", posts: 2 }, { channel: "Facebook", posts: 1 }, { channel: "Instagram", posts: 1 }]);
assert.deepEqual(withoutChannel(on, ["x", "youtube", "linkedin_page", "facebook", "instagram"]), [], "a LinkedIn page takes LinkedIn posts");
assert.deepEqual(withoutChannel([null], []), []);
assert.deepEqual(planProgress({ id: "p", posts: [{ ...posts[1]!, platform: "LinkedIn" }, { ...posts[0]!, platform: "X" }] }, new Map(), today).leftFor, ["LinkedIn"], "only posts still to make");

console.log("plan rules OK");
