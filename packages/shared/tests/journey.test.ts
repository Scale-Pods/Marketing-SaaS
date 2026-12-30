import assert from "node:assert/strict";
import { hasScreen } from "./screens";
import { journeySteps, nextStep, planProgress, plannedPostHref, startedPostHref, studioFor, type JourneyFacts } from "../src/journey";

const path = (href: string) => href.split("?")[0]!;
const nothing: JourneyFacts = { hasBusinessProfile: false, reports: 0, trends: 0, making: null, planToApprove: null, plan: null, posts: 0, toDecide: 0, toSend: 0, ready: 0, approved: 0, sent: 0, results: 0, channels: 0 };
const plan = { id: "p1", planned: 3, made: 0, left: 3, next: { title: "First", href: "/studio?strategy=p1&item=0" }, over: false };
const planned: JourneyFacts = { ...nothing, hasBusinessProfile: true, reports: 1, trends: 4, plan };
const step = (f: Partial<JourneyFacts>, role = "owner", features: { feature: string; level: string }[] = []) => nextStep({ ...nothing, ...f }, role, features);

// ---- a new customer is led from one step to the next, in order ----
const walk: [Partial<JourneyFacts>, string, string][] = [
  [{}, "business", "/clients"],
  [{ hasBusinessProfile: true }, "intelligence", "/intelligence"],
  [{ hasBusinessProfile: true, reports: 1 }, "trends", "/trends"],
  [{ hasBusinessProfile: true, reports: 1, trends: 4 }, "strategy", "/strategy"],
  [{ hasBusinessProfile: true, reports: 1, trends: 4, planToApprove: "p1" }, "strategy", "/strategy/p1"],
  [planned, "create", "/studio?strategy=p1&item=0"],
  [{ ...planned, posts: 1, toDecide: 1 }, "review", "/review"],
  [{ ...planned, posts: 1, approved: 1, ready: 1 }, "publish", "/settings/channels"],
  [{ ...planned, posts: 1, approved: 1, ready: 1, channels: 1 }, "publish", "/publishing"],
  [{ ...planned, plan: { ...plan, over: true, next: null, left: 0 }, sent: 3, channels: 1 }, "strategy", "/strategy"],
];
for (const [facts, id, href] of walk) {
  const next = step(facts);
  assert.equal(next?.step, id, JSON.stringify(facts));
  assert.equal(next.href, href);
  assert.ok(next.title && next.text && next.label);
  assert.ok(hasScreen(path(href).replace("/p1", "/[id]")), `no page for ${href}`);
}

// ---- what is nearly out comes first; when nothing is left, nothing is asked ----
assert.equal(step({ ...planned, ready: 1, toDecide: 2, channels: 1 })?.step, "publish");
assert.equal(step({ ...planned, plan: { ...plan, left: 0, next: null }, channels: 1 }), null);
assert.equal(step({ ...planned, plan: { ...plan, left: 0, next: null } })?.href, "/settings/channels");
assert.match(step({ ...planned, ready: 1, channels: 1 })!.title, /^1 post is /);
assert.match(step({ ...planned, ready: 2, channels: 1 })!.title, /^2 posts are /);
assert.equal(step({ ...planned, toSend: 1 })?.label, "Send for review", "a saved post is not forgotten");
assert.equal(step({ ...planned, toSend: 1, toDecide: 1 })?.label, "Open Creative Review");
// a second plan waiting does not interrupt one that is running, but takes over when it has finished
assert.equal(step({ ...planned, planToApprove: "p2" })?.step, "create");
assert.equal(step({ ...planned, plan: { ...plan, over: true }, planToApprove: "p2" })?.href, "/strategy/p2");
// work already running is not asked for twice
assert.equal(step({ hasBusinessProfile: true, making: "intelligence" })?.label, "See how it is going");
assert.equal(step({ hasBusinessProfile: true, reports: 1, making: "trends" })?.href, "/trends");
assert.equal(step({ ...planned, plan: null, making: "strategy" })?.title, "Your plan is being written");

// ---- people are only asked for what they may do ----
const editor = [{ feature: "brand", level: "edit" }, { feature: "strategy", level: "edit" }, { feature: "studio", level: "edit" }, { feature: "review", level: "edit" }, { feature: "publishing", level: "edit" }];
const less = (feature: string, level: string) => editor.map((f) => (f.feature === feature ? { feature, level } : f));
for (const facts of walk.map(([f]) => f)) assert.equal(step(facts, "viewer", editor.map((f) => ({ ...f, level: "full" }))), null, "a viewer is asked for nothing");
assert.equal(step({}, "editor", less("brand", "view")), null, "nothing later is suggested when the first step is someone else's");
assert.equal(step({ hasBusinessProfile: true }, "editor", less("strategy", "view")), null);
assert.equal(step({ ...planned, toDecide: 1 }, "editor", editor)?.step, "create", "approving needs Full on Review");
assert.equal(step({ ...planned, toDecide: 1 }, "reviewer", less("review", "full"))?.step, "review");
assert.equal(step({ ...planned, ready: 1 }, "editor", editor)?.step, "create", "only owners and admins connect channels");
assert.equal(step({ ...planned, ready: 1, channels: 1 }, "editor", less("publishing", "view"))?.step, "create");
assert.equal(step(planned, "editor", less("studio", "none")), null);
assert.equal(step({}, "editor", []), null, "an unknown level is not permission to change things");

// ---- the bar shows the steps a person can open, and ticks only what is there ----
assert.deepEqual(journeySteps(null, "owner", []).map((s) => s.id), ["business", "intelligence", "trends", "strategy", "create", "review", "publish", "results"]);
assert.ok(journeySteps(null, "owner", []).every((s) => !s.done && hasScreen(s.href)));
assert.deepEqual(journeySteps(planned, "owner", []).filter((s) => s.done).map((s) => s.id), ["business", "intelligence", "trends", "strategy"]);
assert.ok(!journeySteps(null, "editor", [{ feature: "review", level: "none" }]).some((s) => s.id === "review"));
assert.equal(journeySteps(null, "editor", [{ feature: "studio", level: "none" }]).find((s) => s.id === "create")?.href, "/carousel-studio");

// ---- a planned post opens in the studio that makes it ----
assert.equal(studioFor("Carousel"), "carousel");
assert.equal(studioFor("Short video"), "video");
assert.equal(studioFor("Instagram Reel"), "video");
assert.equal(studioFor("Video carousel"), "carousel");
for (const t of ["Single image", "Text post", "", null, undefined]) assert.equal(studioFor(t), "picture");
assert.equal(plannedPostHref("p1", 2, "Carousel"), "/carousel-studio?strategy=p1&item=2");
assert.equal(plannedPostHref("p1", 0, "Short video", (s) => s !== "video_studio"), "/studio?strategy=p1&item=0");
for (const s of ["picture", "carousel", "video"] as const) assert.ok(hasScreen(path(startedPostHref(s, "j"))));

// ---- how far a plan is ----
const posts = [
  { title: "Past", content_type: "Single image", scheduled_date: "2027-01-01" },
  { title: "Later", content_type: "Carousel", scheduled_date: "2027-01-09" },
  { title: "Any day", content_type: "Text post", scheduled_date: null },
  { title: "Today", content_type: "Short video", scheduled_date: "2027-01-05" },
];
const at = (today: string, started: [number, { saved: boolean; href: string }][] = []) => planProgress({ id: "p", posts }, new Map(started), today);
assert.deepEqual(at("2027-01-05"), { id: "p", planned: 4, made: 0, left: 3, next: { title: "Today", href: "/video-studio?strategy=p&item=3" }, over: false });
assert.equal(at("2027-01-05", [[3, { saved: true, href: "" }]]).next?.title, "Later");
assert.equal(at("2027-01-05", [[3, { saved: false, href: "/video-studio?job=v" }]]).next?.href, "/video-studio?job=v", "a post already begun is carried on, not made twice");
assert.equal(at("2027-02-01").over, false, "a post for any day keeps a plan open");
const dated = planProgress({ id: "p", posts: posts.filter((p) => p.scheduled_date) }, new Map(), "2027-02-01");
assert.ok(dated.over && dated.left === 0 && dated.next === null);
assert.equal(planProgress({ id: "p", posts: [] }, new Map(), "2027-02-01").over, false);

console.log("journey rules OK");
