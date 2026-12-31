import { AppError, DEFAULT_TREND_COUNT, cleanSearchTerms, type ChargeSource } from "@growth-os/shared";
import { buildTrendRankingPrompt, generateJson, runMetered, validateTrendRanking, type GatewayDeps, type RawTrendItem } from "@growth-os/ai";
import type { Handler, Logger } from "../runner";
import { childId } from "./ids";
import type { TrendCollector } from "./collectors";
import type { ResearchStore } from "./store";

interface Deps {
  store: ResearchStore;
  gateway: GatewayDeps;
  model: string;
  collectors: Map<string, TrendCollector>;
  log: Logger;
}

const MIN_SCORE = 40;

/** Topics from a job's input (chosen or typed by the customer on the Trends screen), cleaned like any search text. */
function chosenTopics(input: unknown): string[] {
  const raw = (input as { topics?: unknown } | null)?.topics;
  return Array.isArray(raw) ? cleanSearchTerms(raw.filter((t): t is string => typeof t === "string")) : [];
}

/**
 * Collect from each chosen source, rank everything once against the brand, and save the signals.
 * One source failing never fails the run: the result says which sources worked ("4 of 5 sources used").
 * If NOTHING could be collected the run fails with a reason, and the model is never called (no cost).
 * Paid sources are one extra reservation: made BEFORE any search, settled only when the customer got their trends.
 */
export function trendScanHandler(d: Deps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const run = await d.store.getRunForJob(job.id, job.org_id);
    if (!run) throw new AppError("NOT_FOUND", "The scan for this job could not be found.", 404);
    if (run.status === "completed" || run.status === "partial") return { output: { runId: run.id, skipped: true } };

    const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
    const counts = ((job.input_ref ?? {}) as { counts?: Record<string, number> }).counts ?? {};
    const countFor = (source: string) => Math.max(1, Math.min(50, Math.round(counts[source] ?? DEFAULT_TREND_COUNT)));
    // What to search for: the topics the customer picked, else the ones in their latest intelligence report, else (no report)
    // each source falls back to the brand's industry. The run records which, so the screen can say what it was based on.
    const basis = await d.store.latestSearchBasis(job.org_id, job.brand_id);
    const picked = chosenTopics(job.input_ref);
    const terms = picked.length > 0 ? picked : (basis?.topics ?? []);
    await d.store.setRunRunning(run.id, job.org_id, { reportId: basis?.reportId ?? null, topics: terms });

    const scan = async (charge: ChargeSource) => {
      const status: Record<string, { ok: boolean; items?: number; reason?: string }> = {};
      const items: RawTrendItem[] = [];
      let i = 0;
      for (const source of run.sources_requested) {
        i++;
        const collector = d.collectors.get(source);
        if (!collector) {
          status[source] = { ok: false, reason: "This source is not available yet." };
        } else {
          try {
            const got = (await collector.collect({ ctx, count: countFor(source), charge, terms })).map((it) => ({ ...it, topic: it.topic.trim().slice(0, 500) })).filter((it) => it.topic);
            items.push(...got);
            status[source] = { ok: true, items: got.length };
          } catch (e) {
            // Recorded, not hidden: the run shows which source failed and why.
            const reason = (e instanceof Error ? e.message : String(e)).slice(0, 200);
            status[source] = { ok: false, reason };
            d.log.warn("trend source failed", { job_id: job.id, org_id: job.org_id, source });
          }
        }
        await heartbeat({ percent: Math.round((i / (run.sources_requested.length + 1)) * 100), label: `Collected ${source}` });
      }

      const okSources = Object.entries(status).filter(([, s]) => s.ok).map(([k]) => k);
      if (items.length === 0) {
        const reasons = Object.entries(status).map(([k, s]) => `${k}: ${s.reason ?? "no results"}`).join("; ");
        throw new AppError("PROVIDER_ERROR", `None of the sources returned anything (${reasons}). Nothing was charged.`.slice(0, 1000), 502);
      }

      const p = buildTrendRankingPrompt(ctx, items);
      const ranked = await generateJson(d.gateway, {
        orgId: job.org_id, userId: job.created_by, jobId: childId(job.id, "rank"), model: d.model, system: p.system, user: p.user, maxOutputTokens: 3000,
        validate: (v) => validateTrendRanking(v, items, { minScore: MIN_SCORE, keepBestPerSource: true }),
      });
      return { status, okSources, ranked: ranked.data, rankCredits: ranked.credits };
    };

    try {
      const estimateUsd = run.sources_requested.reduce((sum, s) => sum + (d.collectors.get(s)?.estimateUsd?.(countFor(s)) ?? 0), 0);
      const done =
        estimateUsd === 0
          ? { value: await scan(async () => {}), credits: 0 }
          : await runMetered(
              d.gateway,
              { orgId: job.org_id, userId: job.created_by, jobId: childId(job.id, "collect"), usageJobId: job.id, estimateUsd, uses: {} },
              (m) => scan((model, units) => m.external(model, units)),
            );
      // Written after the charge is settled, never before.
      const { status, okSources, ranked, rankCredits } = done.value;
      const complete = okSources.length === run.sources_requested.length;
      await d.store.finishRun(run.id, job.org_id, { status: complete ? "completed" : "partial", sourcesCompleted: okSources, sourceStatus: status, summary: ranked.summary || `${ranked.signals.length} relevant trends found.` }, ranked.signals);
      await heartbeat({ percent: 100, label: "Done" });
      return { output: { runId: run.id, signals: ranked.signals.length, sourcesUsed: okSources.length, sourcesRequested: run.sources_requested.length }, costCredits: done.credits + rankCredits };
    } catch (e) {
      const reason = e instanceof AppError ? e.message : "Something went wrong while collecting or ranking the trends.";
      await d.store.failRun(run.id, job.org_id, reason);
      throw e;
    }
  };
}
