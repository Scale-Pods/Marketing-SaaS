import assert from "node:assert/strict";
import { formatMix, goalProgress, percentages, pillarMix, planFormat, planGoal, planTimeline, platformRates, stageMix, strategyMarkdown, type StrategyPost, type StrategySource } from "../src/strategy";

const post = (over: Partial<StrategyPost>): StrategyPost => ({ scheduled_date: "2027-01-04", platform: "linkedin", content_type: "post", title: "A post", ...over });
const goal_plan = { goal: "leads", statement: "More booked audits", metric: "enquiries", target: 12, target_from: "suggested", why: "A guess", audience: "Founders", message: "Know what to automate", action: "Book an audit", channels: ["LinkedIn", "ig"], tests: [{ test: "Two openings", learn: "Which is read" }, { learn: "nothing" }] };
const plan: StrategySource = {
  scope: "week",
  summary: "Short and clear.",
  sections: {
    goal_plan,
    campaign_planning: { campaigns: [{ name: "Launch", start: "2027-01-04", end: "2027-01-07", objective: "O", key_message: "K", channels: ["linkedin"] }, { name: "Odd dates", start: "2027-01-09", end: "2027-01-02" }, { name: "Old plan", duration: "4 weeks" }] },
    content_pillars: { pillars: [{ name: "How to", why: "W", purpose: "educate", share: 60, example_angles: ["One | two"] }, { name: "Proof", why: "W", purpose: "trust", share: 40, example_angles: [] }] },
    platform_strategy: { platforms: [{ platform: "LinkedIn", role: "Main", posts_per_week: 3, goal: "Comments" }, { platform: "Facebook", role: "Extra", posts_per_week: 1 }] },
  },
  calendar: [
    post({ pillar: "how to", stage: "discover" }),
    post({ pillar: "How to", stage: "consider", content_type: "Carousel", platform: "Instagram", scheduled_date: "2027-01-06" }),
    post({ pillar: "Something new", stage: "discover", content_type: "Reel", scheduled_date: null, title: "# Not a heading\nor | a cell" }),
  ],
};

// ---- counts come from the posts, and the same count always shows the same share ----
assert.deepEqual(percentages([1, 1, 1]), [33, 33, 33]);
assert.deepEqual(percentages([2, 2, 3]), [29, 29, 43]);
assert.deepEqual(percentages([0, 0]), [0, 0]);
assert.deepEqual(pillarMix(plan, []).map((r) => [r.name, r.posts, r.share, r.target, r.note]), [["How to", 2, 67, 60, "Teach"], ["Proof", 0, 0, 40, "Build trust"], ["Something new", 1, 33, null, ""]]);
assert.deepEqual(pillarMix(plan, [{ name: "Proof", target: 50 }]).map((r) => [r.name, r.posts, r.target]), [["Proof", 0, 50], ["how to", 2, null], ["Something new", 1, null]], "the brand's own pillars and shares come first");
assert.deepEqual(stageMix(plan).map((r) => [r.id, r.name, r.posts, r.share]), [["discover", "Discover", 2, 67], ["consider", "Consider", 1, 33], ["act", "Act", 0, 0]]);
assert.deepEqual(stageMix({ ...plan, calendar: [post({})] }), [], "nothing to show for a plan made before stages");
assert.deepEqual(formatMix(plan).map((r) => [r.name, r.posts]), [["Picture post", 1], ["Carousel", 1], ["Short video", 1]]);
for (const [type, platform, format] of [["Poll", "linkedin", "post"], ["Instagram Reel", "instagram", "video"], ["post", "YouTube", "video"], ["carousel", "YouTube", "video"], ["Carousel video", "instagram", "video"], [null, null, "post"]] as const) assert.equal(planFormat(type, platform), format);

// ---- how often ----
assert.deepEqual(platformRates(plan).map((r) => [r.name, r.posts, r.perWeek, r.aim]), [["LinkedIn", 2, 2, 3], ["Facebook", 0, 0, 1], ["Instagram", 1, 1, null]]);
assert.equal(platformRates({ ...plan, scope: "month" })[0]!.perWeek, 0.5);
assert.equal(platformRates({ ...plan, scope: "day" })[0]!.perWeek, null);

// ---- the goal ----
const goal = planGoal(plan.sections)!;
assert.deepEqual([goal.goal, goal.target, goal.from, goal.channels, goal.tests.length], ["Get more enquiries", 12, "suggested", ["LinkedIn", "Instagram"], 1]);
for (const bad of [null, {}, { goal_plan: "x" }, { goal_plan: { ...goal_plan, target: 0 } }, { goal_plan: { ...goal_plan, metric: "fame" } }]) assert.equal(planGoal(bad), null);
const results = { posts: 2, reach: 500, engagement: 40, clicks: 3 };
assert.equal(goalProgress(goal, results), null, "the networks do not report enquiries, so nothing is claimed");
assert.deepEqual(goalProgress({ ...goal, metric: "reach", target: 400 }, results), { value: 500, percent: 100 });
assert.deepEqual(goalProgress({ ...goal, metric: "engagement", target: 100 }, results), { value: 40, percent: 40 });
assert.equal(goalProgress({ ...goal, metric: "reach" }, { ...results, posts: 0 }), null, "no results yet is not zero results");

// ---- the line of days ----
const t = planTimeline(plan)!;
assert.deepEqual([t.start, t.end, t.days.length, t.posts], ["2027-01-04", "2027-01-07", 4, [1, 0, 1, 0]]);
assert.deepEqual(t.campaigns, [{ name: "Launch", from: 0, to: 3, channels: ["LinkedIn"] }], "campaigns without usable dates are left out");
assert.equal(planTimeline({ ...plan, sections: {}, calendar: [post({ scheduled_date: null })] }), null);
assert.equal(planTimeline({ ...plan, calendar: [post({}), post({ scheduled_date: "2029-01-01" })] })!.days.length, 45);

// ---- as a document ----
const md = strategyMarkdown(plan, "ScalePods\nweek plan");
for (const has of ["# ScalePods week plan\n", "**Target:** 12 enquiries (suggested)", "| Launch | Mon 4 Jan to Thu 7 Jan |", "| Old plan | 4 weeks |", "**Share of posts:** 60%", "- One \\| two", "| Any day | LinkedIn | Short video | # Not a heading or \\| a cell | Something new | Discover |", "- Two openings: Which is read"]) assert.ok(md.includes(has), has);
assert.ok(!/^# Not a heading/m.test(md));
assert.equal(strategyMarkdown({ scope: "week", sections: null, calendar: [], summary: null }, "Empty"), "# Empty\n");

console.log("strategy rules OK");
