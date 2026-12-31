import { test } from "node:test";
import assert from "node:assert/strict";
import { LEARN_MIN_POSTS, learnFrom, learnedNothing, lessonsOf, planLearned, type PastPost } from "../src/learn";

const now = new Date("2027-01-20T12:00:00Z");
const post = (id: string, over: Partial<PastPost> = {}): PastPost => ({
  id, itemId: `i-${id}`, title: `Post ${id}`, platform: "instagram", format: "picture post", publishedAt: "2027-01-10T09:00:00Z", opening: "Hello", engagement: 10, engagementRate: null, ...over,
});

test("the posts that did better and worse than usual are named, best first", () => {
  const l = learnFrom([post("a"), post("b", { engagement: 40 }), post("c", { engagement: 1 }), post("d", { engagement: 11 }), post("e", { engagement: 90 })], now);
  assert.equal(l.posts, 5);
  assert.deepEqual(l.refs.map((r) => [r.ref, r.id, r.verdict]), [["P1", "e", "well"], ["P2", "b", "well"], ["P3", "c", "poorly"]]);
});

test("each network is compared with itself", () => {
  const big = ["a", "b", "c"].map((id) => post(id, { platform: "youtube", engagement: 1000 }));
  const small = [post("s1", { platform: "linkedin", engagement: 5 }), post("s2", { platform: "linkedin", engagement: 5 }), post("s3", { platform: "linkedin", engagement: 30 })];
  assert.deepEqual(learnFrom([...big, ...small], now).refs.map((r) => r.id), ["s3"]);
});

test("a network with one or two posts has no usual, so nothing is said about it", () => {
  const rows = [...["a", "b", "c", "d"].map((id) => post(id)), post("x", { platform: "x", engagement: 900 })];
  assert.deepEqual(learnFrom(rows, now), { posts: 5, refs: [] });
});

test("too few posts teach nothing, and numbers still growing or too old do not count", () => {
  const four = [1, 50, 3, 80].map((engagement, i) => post(`p${i}`, { engagement }));
  assert.deepEqual(learnFrom(four, now), { posts: 4, refs: [] });
  assert.equal(learnFrom([...four, post("new", { publishedAt: "2027-01-19T12:00:00Z" })], now).posts, 4);
  assert.equal(learnFrom([...four, post("old", { publishedAt: "2026-09-01T12:00:00Z" })], now).posts, 4);
});

test("the rate decides only when every post on that network has one", () => {
  const rated = [0.01, 0.01, 0.01, 0.01, 0.08].map((engagementRate, i) => post(`r${i}`, { engagementRate, engagement: 100 - i * 20 }));
  assert.deepEqual(learnFrom(rated, now).refs.map((r) => r.id), ["r4"]);
  const mixed = learnFrom([{ ...rated[0]!, engagementRate: null }, ...rated.slice(1)], now);
  assert.equal(mixed.refs[0]!.id, "r0");
});

test("one like among silent posts is no triumph", () => {
  const quiet = [0, 0, 0, 0, 0].map((engagement, i) => post(`q${i}`, { engagement }));
  assert.deepEqual(learnFrom(quiet, now).refs, []);
});

test("at most three good and two weak ones", () => {
  const many = [100, 90, 80, 70, 10, 10, 10, 10, 10, 1, 1, 1].map((engagement, i) => post(`m${i}`, { engagement }));
  const v = learnFrom(many, now).refs.map((r) => r.verdict);
  assert.deepEqual(v, ["well", "well", "well", "poorly", "poorly"]);
});

test("the app names the posts: one the AI made up is dropped, one it skipped stays", () => {
  const l = learnFrom([post("a"), post("b", { engagement: 40 }), post("c", { engagement: 1 }), post("d"), post("e")], now);
  const out = lessonsOf(l, [{ post: "p1", lesson: " People like faces. ", change: "Two posts show the team." }, { post: "P9", lesson: "Invented", change: "x" }]);
  assert.deepEqual(out.lessons.map((x) => [x.title, x.lesson, x.change]), [["Post b", "People like faces.", "Two posts show the team."], ["Post c", "", ""]]);
  assert.ok(!JSON.stringify(out).includes("engagement"), "no numbers are kept");
  assert.deepEqual(planLearned({ goal_plan: { learned: JSON.parse(JSON.stringify(out)) } }), out);
});

test("older plans have nothing to show, and broken data is left out", () => {
  assert.equal(planLearned({}), null);
  assert.equal(planLearned({ goal_plan: { goal: "sales" } }), null);
  assert.deepEqual(planLearned({ goal_plan: { learned: { posts: 7, lessons: [{ title: "", verdict: "well" }, { title: "T", verdict: "odd" }, 3] } } }), { posts: 7, lessons: [] });
});

test("nothing learned is said plainly", () => {
  assert.match(learnedNothing({ posts: 0, lessons: [] }), /No past post has results/);
  assert.match(learnedNothing({ posts: 1, lessons: [] }), /1 past post has/);
  assert.match(learnedNothing({ posts: LEARN_MIN_POSTS - 1, lessons: [] }), /4 past posts have.*needs 5/);
  assert.match(learnedNothing({ posts: 9, lessons: [] }), /last 9 posts did about equally/);
});
