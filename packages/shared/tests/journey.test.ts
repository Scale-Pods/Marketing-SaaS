import assert from "node:assert/strict";
import { hasScreen } from "./screens";
import { journeySteps, nextStep, type JourneyFacts } from "../src/journey";

const path = (href: string) => href.split("?")[0]!;
const nothing: JourneyFacts = { hasBusinessProfile: false, reports: 0, trends: 0, making: null, planToApprove: null, planWaiting: null, plan: null, posts: 0, toDecide: 0, toSend: 0, ready: 0, readyFor: [], approved: 0, sent: 0, results: 0, channels: 0, channelPlatforms: [] };
const plan = { id: "p1", planned: 3, made: 0, left: 3, missed: 0, leftFor: [], next: { title: "First", href: "/studio?planned=a1" }, over: false };
const planned: JourneyFacts = { ...nothing, hasBusinessProfile: true, reports: 1, trends: 4, plan };
const step = (f: Partial<JourneyFacts>, role = "owner", features: { feature: string; level: string }[] = []) => nextStep({ ...nothing, ...f }, role, features);

// ---- a new customer is led from one step to the next, in order ----
const walk: [Partial<JourneyFacts>, string, string][] = [
  [{}, "business", "/clients"],
  [{ hasBusinessProfile: true }, "intelligence", "/intelligence"],
  [{ hasBusinessProfile: true, reports: 1 }, "trends", "/trends"],
  [{ hasBusinessProfile: true, reports: 1, trends: 4 }, "strategy", "/strategy"],
  [{ hasBusinessProfile: true, reports: 1, trends: 4, planToApprove: "p1" }, "strategy", "/strategy/p1"],
  [planned, "create", "/strategy/p1"],
  [{ ...planned, making: "posts" }, "create", "/strategy/p1"],
  [{ ...planned, plan: { ...plan, left: 1 } }, "create", "/studio?planned=a1"],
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
// The next plan, made while this one still runs, comes up once this one has nothing left to make.
assert.match(step({ ...planned, plan: { ...plan, next: null, left: 0 }, planToApprove: "p2", channels: 1 })?.title ?? "", /next plan is ready/);
// someone who may not approve their own plan is told who does, and is not sent to make another
assert.match(step({ ...planned, plan: null, planWaiting: "p1" })!.text, /another owner or admin/);
assert.equal(step({ ...planned, plan: { ...plan, over: true }, planWaiting: "p2" })?.href, "/strategy/p2");
assert.equal(step({ ...planned, planWaiting: "p2" })?.step, "create", "a running plan goes on");
// one click makes them all, for someone who may spend credits; the others go post by post
assert.equal(step(planned)?.label, "Make the posts");
assert.equal(step(planned, "editor", [{ feature: "studio", level: "edit" }, { feature: "strategy", level: "full" }])?.href, "/studio?planned=a1");
assert.match(step({ ...planned, making: "posts", plan: { ...plan, left: 0, next: null } })!.title, /being made/);
assert.equal(step({ ...planned, making: "posts", toDecide: 1 })?.step, "review", "a finished post does not wait for the others");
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
assert.equal(step(planned, "editor", [...less("studio", "none"), { feature: "carousel_studio", level: "edit" }])?.step, "create", "one of the two studios is enough");
assert.equal(step({}, "editor", []), null, "an unknown level is not permission to change things");

// ---- the bar shows the steps a person can open, and ticks only what is there ----
assert.deepEqual(journeySteps(null, "owner", []).map((s) => s.id), ["business", "intelligence", "trends", "strategy", "create", "review", "publish", "results"]);
assert.ok(journeySteps(null, "owner", []).every((s) => !s.done && hasScreen(s.href)));
assert.deepEqual(journeySteps(planned, "owner", []).filter((s) => s.done).map((s) => s.id), ["business", "intelligence", "trends", "strategy"]);
assert.ok(!journeySteps(null, "editor", [{ feature: "review", level: "none" }]).some((s) => s.id === "review"));
assert.equal(journeySteps(null, "editor", [{ feature: "studio", level: "none" }]).find((s) => s.id === "create")?.href, "/create");
assert.equal(journeySteps(null, "editor", [{ feature: "studio", level: "none" }, { feature: "carousel_studio", level: "none" }]).find((s) => s.id === "create")?.href, "/create", "videos are made from Create too");
assert.equal(journeySteps(null, "editor", [{ feature: "studio", level: "none" }, { feature: "carousel_studio", level: "none" }, { feature: "video_studio", level: "none" }]).find((s) => s.id === "create"), undefined);

console.log("journey rules OK");
