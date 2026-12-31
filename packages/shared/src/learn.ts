/**
 * What the next plan learns from: past posts with real results, each compared with the usual result on its own network, so a
 * small network is never judged against a big one. The app picks the posts and keeps their names; the AI only writes what
 * they teach. Few posts prove nothing, so with too few it says that instead. Pure rules, no database.
 */
export interface PastPost {
  /** The published post. */
  id: string;
  /** The content it was made from, while that still exists. */
  itemId: string | null;
  title: string;
  platform: string;
  format: string;
  publishedAt: string;
  /** How the caption begins. */
  opening: string;
  engagement: number;
  /** Null when the network does not report how many people saw it. */
  engagementRate: number | null;
}

/** Fewer posts with results than this and a plan learns nothing from them. */
export const LEARN_MIN_POSTS = 5;
/** Fewer than this on one network and there is no "usual" to compare with. */
const MIN_ON_NETWORK = 3;
/** Numbers are still growing in the first days. */
export const LEARN_SETTLE_DAYS = 2;
export const LEARN_DAYS = 90;
const WELL = 1.25;
const POORLY = 0.75;
const MOST = { well: 3, poorly: 2 } as const;

export type LearnVerdict = keyof typeof MOST;
export interface LearnRef extends PastPost {
  /** "P1": how the AI points at it. */
  ref: string;
  verdict: LearnVerdict;
}
export interface Learning {
  /** Posts with settled results that were looked at. */
  posts: number;
  /** The ones that stand out. Empty with too few posts, or when they all did about the same. */
  refs: LearnRef[];
}

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

export function learnFrom(all: readonly PastPost[], now: Date): Learning {
  const settled = all.filter((p) => {
    const age = (now.getTime() - Date.parse(p.publishedAt)) / 86_400_000;
    return age >= LEARN_SETTLE_DAYS && age <= LEARN_DAYS;
  });
  if (settled.length < LEARN_MIN_POSTS) return { posts: settled.length, refs: [] };

  const networks = new Map<string, PastPost[]>();
  for (const p of settled) networks.set(p.platform, [...(networks.get(p.platform) ?? []), p]);
  const scored = [...networks.values()].flatMap((posts) => {
    if (posts.length < MIN_ON_NETWORK) return [];
    // The rate is fairer, but only when every post here has one.
    const rated = posts.every((p) => p.engagementRate !== null);
    const score = (p: PastPost) => (rated ? p.engagementRate! * 100 : p.engagement);
    // One is added so that a network where most posts got nothing does not turn a single like into a triumph.
    const usual = median(posts.map(score)) + 1;
    return posts.map((p) => ({ post: p, ratio: (score(p) + 1) / usual }));
  });
  const newest = (a: { post: PastPost }, b: { post: PastPost }) => b.post.publishedAt.localeCompare(a.post.publishedAt);
  const well = scored.filter((s) => s.ratio >= WELL).sort((a, b) => b.ratio - a.ratio || newest(a, b)).slice(0, MOST.well);
  const poorly = scored.filter((s) => s.ratio <= POORLY).sort((a, b) => a.ratio - b.ratio || newest(a, b)).slice(0, MOST.poorly);
  const refs = [...well.map((s) => ({ ...s.post, verdict: "well" as const })), ...poorly.map((s) => ({ ...s.post, verdict: "poorly" as const }))];
  return { posts: settled.length, refs: refs.map((r, i) => ({ ...r, ref: `P${i + 1}` })) };
}

/** What a plan keeps about a past post. No numbers: who may see results can open them, others only see the name. */
export interface PlanLesson {
  postId: string;
  itemId: string | null;
  title: string;
  platform: string;
  publishedAt: string;
  verdict: LearnVerdict;
  /** What it teaches, and what this plan does because of it. Empty when the AI had nothing to say about it. */
  lesson: string;
  change: string;
}
export interface PlanLearned {
  posts: number;
  lessons: PlanLesson[];
}

/** The app's own list of posts with the AI's words added. A post the AI made up is dropped; one it skipped keeps its name. */
export function lessonsOf(learning: Learning, said: readonly { post: string; lesson: string; change: string }[]): PlanLearned {
  return {
    posts: learning.posts,
    lessons: learning.refs.map((r) => {
      const words = said.find((s) => s.post.trim().toUpperCase() === r.ref);
      return { postId: r.id, itemId: r.itemId, title: r.title, platform: r.platform, publishedAt: r.publishedAt, verdict: r.verdict, lesson: words?.lesson.trim() ?? "", change: words?.change.trim() ?? "" };
    }),
  };
}

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** What a finished plan learned from. Null for plans made before this existed. */
export function planLearned(sections: unknown): PlanLearned | null {
  const goal = isRow(sections) ? sections.goal_plan : null;
  const l = isRow(goal) ? goal.learned : null;
  if (!isRow(l) || typeof l.posts !== "number") return null;
  const lessons = (Array.isArray(l.lessons) ? l.lessons.filter(isRow) : []).flatMap((x): PlanLesson[] =>
    str(x.title) && (x.verdict === "well" || x.verdict === "poorly")
      ? [{ postId: str(x.postId), itemId: str(x.itemId) || null, title: str(x.title), platform: str(x.platform), publishedAt: str(x.publishedAt), verdict: x.verdict, lesson: str(x.lesson), change: str(x.change) }]
      : [],
  );
  return { posts: l.posts, lessons };
}

/** Said when there is nothing to name. */
export function learnedNothing(l: PlanLearned): string {
  if (l.posts === 0) return "No past post has results yet, so this plan starts from your business, report and trends. Once five posts have results, new plans learn from them.";
  if (l.posts < LEARN_MIN_POSTS) return `Only ${l.posts} past ${l.posts === 1 ? "post has" : "posts have"} results so far. That is too few to learn from: a plan needs ${LEARN_MIN_POSTS}.`;
  return `Your last ${l.posts} posts did about equally well, so none of them stands out to learn from yet.`;
}
