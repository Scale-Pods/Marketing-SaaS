import { AppError, LEARN_DAYS, aiChoice, aiChoiceOf, learnFrom, lessonsOf } from "@growth-os/shared";
import {
  STRATEGY_SECTIONS,
  applyChosenGoal,
  buildCalendarPrompt,
  buildStrategySectionPrompt,
  buildStrategySummaryPrompt,
  calendarWindow,
  decidedSoFar,
  postWindow,
  findUnapprovedStatistics,
  generateJson,
  generateText,
  validateCalendar,
  validateStrategySection,
  type CalendarEntry,
  type GatewayDeps,
  type StrategyInput,
  type StrategyKey,
} from "@growth-os/ai";
import type { BrandContext } from "@growth-os/shared";
import type { Handler, Logger } from "../runner";
import { childId } from "./ids";
import { withChosenAi, type WritingAi } from "./chosen-ai";
import { removeUnapprovedStatistics } from "./clean";
import type { ResearchStore, StrategyRow } from "./store";

interface Deps {
  store: ResearchStore;
  gateway: GatewayDeps;
  model: string;
  now: () => Date;
  log: Logger;
}

const SECTION_TOKENS = 1200;
const CALENDAR_TOKENS = { day: 1000, week: 2500, month: 5000 } as const;

function today(input: unknown, now: Date): string {
  const t = (input as { today?: unknown } | null)?.today;
  return typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : now.toISOString().slice(0, 10);
}

async function inputFor(d: Deps, orgId: string, brandId: string, row: StrategyRow, todayStr: string): Promise<StrategyInput> {
  const found = await d.store.signalsFor(row.source_signal_ids, orgId, brandId);
  // The snapshot keeps the strategy readable even if signals were pruned later.
  const signals = found.length ? found : row.source_signals_snapshot.map((s) => ({ source: s.source, topic: s.topic, reason: null as string | null }));
  return {
    scope: row.scope,
    platform: row.platform,
    contentType: row.content_type,
    signals,
    today: todayStr,
    goal: row.goal,
    goalTarget: row.goal_target,
    intelligenceSummary: await d.store.latestIntelligenceSummary(orgId, brandId),
    past: learnFrom(await d.store.pastPosts(orgId, brandId, new Date(d.now().getTime() - LEARN_DAYS * 86_400_000).toISOString()), d.now()),
    recentTitles: await d.store.recentTitles(orgId, brandId, row.id),
  };
}

/** Run one JSON part. Invented statistics are rejected inside the validator, so the gateway's single retry covers them. */
function sectionRunner(d: WritingAi, ctx: BrandContext, orgId: string, userId: string | null, jobId: string) {
  const reject = (value: unknown) => {
    const bad = findUnapprovedStatistics(JSON.stringify(value), ctx);
    if (bad.length) throw new Error(`unsupported statistics: ${bad.join(", ")}`);
  };
  return {
    async section(key: StrategyKey, input: StrategyInput, written: Record<string, unknown>): Promise<Record<string, unknown>> {
      const p = buildStrategySectionPrompt(key, ctx, { ...input, decided: decidedSoFar(written, key) });
      const r = await generateJson(d.gateway, {
        orgId, userId, jobId: childId(jobId, key), model: d.model, system: p.system, user: p.user, maxOutputTokens: SECTION_TOKENS,
        validate: (v) => {
          const out = validateStrategySection(key, v, calendarWindow(input.today, input.scope));
          reject(out);
          if (key !== "goal_plan") return out;
          // The posts and their names come from the results; the AI's words about them are added.
          const { lessons, ...goal } = out as { lessons?: { post: string; lesson: string; change: string }[] };
          return { ...applyChosenGoal(goal, input), learned: lessonsOf(input.past ?? { posts: 0, refs: [] }, lessons ?? []) };
        },
      });
      return r.data;
    },
    async calendar(input: StrategyInput, written: Record<string, unknown>): Promise<CalendarEntry[]> {
      const p = buildCalendarPrompt(ctx, { ...input, decided: decidedSoFar(written, "content_calendar") });
      const window = postWindow(input);
      const r = await generateJson(d.gateway, {
        orgId, userId, jobId: childId(jobId, "content_calendar"), model: d.model, system: p.system, user: p.user, maxOutputTokens: CALENDAR_TOKENS[input.scope],
        validate: (v) => {
          const items = validateCalendar(v, window);
          reject(items);
          return items;
        },
      });
      return r.data;
    },
    async summary(sections: Record<string, unknown>): Promise<string> {
      const p = buildStrategySummaryPrompt(ctx, sections);
      const r = await generateText(d.gateway, { orgId, userId, jobId: childId(jobId, "summary"), model: d.model, system: p.system, user: p.user, maxOutputTokens: 500 });
      return removeUnapprovedStatistics(r.text, ctx);
    },
  };
}

/** Builds a whole strategy: six parts, a calendar and a summary. Parts are saved as they finish. */
export function strategyHandler(d: Deps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const row = await d.store.getStrategyForJob(job.id, job.org_id);
    if (!row) throw new AppError("NOT_FOUND", "The strategy for this job could not be found.", 404);
    if (row.status === "completed" || row.status === "approved") return { output: { strategyId: row.id, skipped: true } };

    const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
    const input = await inputFor(d, job.org_id, job.brand_id, row, today(job.input_ref, d.now()));
    const sections: Record<string, unknown> = { ...row.sections };
    const total = STRATEGY_SECTIONS.length + 2;
    let step = 0;

    try {
      const choice = aiChoice((job.input_ref as { ai?: unknown } | null)?.ai);
      const costCredits = await withChosenAi(d, job, { choice, kind: "strategy", extras: { scope: row.scope } }, async (ai) => {
        const run = sectionRunner(ai, ctx, job.org_id, job.created_by, job.id);
        await d.store.setAiModel("strategies", row.id, job.org_id, ai.model);
        for (const def of STRATEGY_SECTIONS) {
          step++;
          if (sections[def.key]) continue;
          const value = await run.section(def.key, input, sections);
          sections[def.key] = value;
          await d.store.saveStrategySection(row.id, job.org_id, def.key, value);
          await heartbeat({ percent: Math.round((step / total) * 100), label: def.title });
        }
        step++;
        if (row.content_calendar.length === 0) {
          const items = await run.calendar(input, sections);
          await d.store.saveCalendar(row.id, job.org_id, items);
          await heartbeat({ percent: Math.round((step / total) * 100), label: "Content calendar" });
        }
        const summary = await run.summary(sections);
        await d.store.finishStrategy(row.id, job.org_id, summary);
      });
      await heartbeat({ percent: 100, label: "Done" });
      return { output: { strategyId: row.id }, costCredits };
    } catch (e) {
      const reason = e instanceof AppError ? e.message : "Something went wrong while building the strategy.";
      await d.store.failStrategy(row.id, job.org_id, `${Object.keys(sections).length} of ${STRATEGY_SECTIONS.length} parts finished. ${reason}`);
      throw e;
    }
  };
}

/** Regenerate ONE part (or the calendar) of a finished strategy. If it fails, the old content stays. */
export function strategySectionHandler(d: Deps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const inp = (job.input_ref ?? {}) as { strategy_id?: string; section?: string };
    const strategyId = typeof inp.strategy_id === "string" ? inp.strategy_id : "";
    const section = typeof inp.section === "string" ? inp.section : "";
    const isCalendar = section === "content_calendar";
    const def = STRATEGY_SECTIONS.find((s) => s.key === section);
    if (!isCalendar && !def) throw new AppError("VALIDATION_ERROR", "That strategy part is not known.", 400);

    const row = await d.store.getStrategy(strategyId, job.org_id);
    if (!row || (row.status !== "completed" && row.status !== "approved")) throw new AppError("NOT_FOUND", "That strategy was not found or is not ready.", 404);

    const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
    // The rest of the plan stands, so a part written again fits the same days. New posts are never planned for days gone by.
    const now = today(job.input_ref, d.now());
    const start = row.starts_on && calendarWindow(row.starts_on, row.scope).end >= now ? row.starts_on : now;
    const input = { ...(await inputFor(d, job.org_id, job.brand_id, row, start)), notBefore: now };

    await heartbeat({ percent: 10, label: isCalendar ? "Content calendar" : def!.title });
    // Written again by the AI that wrote the rest, so the plan keeps one voice.
    const costCredits = await withChosenAi(d, job, { choice: aiChoiceOf(row.ai_model), ...(isCalendar ? { kind: "calendar" as const, extras: { scope: row.scope } } : { kind: "section" as const }) }, async (ai) => {
      const run = sectionRunner(ai, ctx, job.org_id, job.created_by, job.id);
      if (isCalendar) await d.store.saveCalendar(row.id, job.org_id, await run.calendar(input, row.sections));
      else await d.store.saveStrategySection(row.id, job.org_id, def!.key, await run.section(def!.key, input, row.sections));
    });
    await heartbeat({ percent: 100, label: "Done" });
    return { output: { strategyId: row.id, section }, costCredits };
  };
}
