import { AppError, SOCIAL_PROFILE_LABELS, SOCIAL_PROFILE_PLATFORMS, aiChoice, profileUrl, reportExtras, socialProfileUsd, type SocialProfilePlatform } from "@growth-os/shared";
import {
  INTELLIGENCE_SECTIONS,
  buildIntelligenceSectionPrompt,
  buildIntelligenceSummaryPrompt,
  buildSearchTopicsPrompt,
  findUnapprovedStatistics,
  generateJson,
  generateText,
  runMetered,
  validateSearchTopics,
  type Evidence,
  type GatewayDeps,
  type IntelligenceKey,
  type Prompt,
} from "@growth-os/ai";
import type { Handler, Logger } from "../runner";
import { childId } from "./ids";
import { withChosenAi, type WritingAi } from "./chosen-ai";
import { removeUnapprovedStatistics } from "./clean";
import type { ResearchStore } from "./store";
import type { SocialReader } from "./social-profiles";

/** Marks a section we did not send to the model because there was nothing to analyse. */
const NO_ANALYSIS = "_No analysis available._";

const isSocial = (key: string): key is SocialProfilePlatform => (SOCIAL_PROFILE_PLATFORMS as readonly string[]).includes(key);

const noLink = (p: SocialProfilePlatform, raw: string) =>
  raw
    ? `${NO_ANALYSIS}\n\nThe ${SOCIAL_PROFILE_LABELS[p]} link on the Business page is not a ${p === "linkedin" ? "company page" : "profile page"} address, so it was not read. Correct it and run the report again.`
    : `${NO_ANALYSIS}\n\nNo ${SOCIAL_PROFILE_LABELS[p]} link is set for this brand. Add it under Social platforms on the Business page to get this analysis.`;

interface Deps {
  store: ResearchStore;
  gateway: GatewayDeps;
  model: string;
  /** Fetch a web page as plain text (safe against private addresses). */
  fetchPage: (url: string) => Promise<string>;
  /** Reads the brand's social profiles. Null when no data service is set up. */
  social?: SocialReader | null;
  log: Logger;
}

/**
 * Builds the business intelligence report, one section at a time. Sections that have no evidence to analyse are
 * written as an honest "no analysis available" note without calling the model (no cost, no invented analysis).
 * Finished sections are saved as they complete, so a failure keeps the work done so far and a retry only does the rest.
 */
export function intelligenceHandler(d: Deps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const report = await d.store.getReportForJob(job.id, job.org_id);
    if (!report) throw new AppError("NOT_FOUND", "The report for this job could not be found.", 404);
    if (report.status === "completed") return { output: { reportId: report.id, skipped: true } };

    const ctx = await d.store.loadBrandContext(job.org_id, job.brand_id);
    const sections: Record<string, string> = { ...report.sections };
    const total = INTELLIGENCE_SECTIONS.length + 1;
    let step = Object.keys(sections).length;

    const writer = ({ gateway, model }: WritingAi) => async (key: string, prompt: Prompt): Promise<string> => {
      const base = { orgId: job.org_id, userId: job.created_by, model, system: prompt.system, maxOutputTokens: 1500 };
      let text = (await generateText(gateway, { ...base, jobId: childId(job.id, key), user: prompt.user })).text;
      const bad = findUnapprovedStatistics(text, ctx);
      if (bad.length) {
        text = (
          await generateText(gateway, {
            ...base,
            jobId: childId(job.id, `${key}:retry`),
            user: `${prompt.user}\n\nYour previous answer contained statistics that are not approved: ${bad.join(", ")}. Rewrite the section without any statistics except the approved facts.`,
          })
        ).text;
      }
      return removeUnapprovedStatistics(text, ctx);
    };

    try {
      const url = await d.store.websiteUrl(job.org_id, job.brand_id);
      const competitors = await d.store.listCompetitors(job.org_id, job.brand_id);
      const socialUrls = await d.store.socialUrls(job.org_id, job.brand_id);

      const choice = aiChoice((job.input_ref as { ai?: unknown } | null)?.ai);
      // What it will read decides part of the price; only pages that can be read count.
      const extras = d.social ? reportExtras(socialUrls) : {};
      const costCredits = await withChosenAi(d, job, { choice, kind: "report", extras }, async ({ gateway, model }) => {
        const ai = writer({ gateway, model });
        await d.store.setAiModel("intelligence_reports", report.id, job.org_id, model);
        const save = async (key: IntelligenceKey, title: string, text: string) => {
          step++;
          sections[key] = text;
          await d.store.saveReportSection(report.id, job.org_id, key, text);
          await heartbeat({ percent: Math.round((step / total) * 100), label: title });
        };
        const titleOf = (key: string) => INTELLIGENCE_SECTIONS.find((s) => s.key === key)?.title ?? key;

        // Social profiles first. Reading them is paid for separately: reserved before the search, and charged only once
        // the sections that use it are written (the reservation is released if writing them fails).
        const pending = SOCIAL_PROFILE_PLATFORMS.filter((p) => !sections[p]);
        const readable = d.social ? pending.flatMap((p) => { const url = profileUrl(p, socialUrls[p]); return url ? [{ p, url }] : []; }) : [];
        if (d.social && readable.length > 0) {
          const reader = d.social;
          const estimateUsd = readable.reduce((sum, r) => sum + socialProfileUsd(r.p), 0);
          await runMetered(gateway, { orgId: job.org_id, userId: job.created_by, jobId: childId(job.id, "social"), usageJobId: job.id, estimateUsd, uses: {} }, async (m) => {
            await heartbeat({ percent: 5, label: "Reading your social pages" });
            const read = await Promise.all(
              readable.map(async ({ p, url }) => {
                try {
                  return { p, evidence: await reader.read(p, url, (model, units) => m.external(model, units)) };
                } catch (e) {
                  // Recorded in the section, not hidden: one unreadable page does not fail the report.
                  d.log.warn("social page could not be read", { job_id: job.id, org_id: job.org_id, platform: p });
                  return { p, reason: (e instanceof Error ? e.message : "The page could not be read.").slice(0, 300) };
                }
              }),
            );
            for (const r of read) {
              const text = r.evidence
                ? await ai(r.p, buildIntelligenceSectionPrompt(r.p, ctx, { evidence: { [r.p]: r.evidence }, competitors }))
                : `${NO_ANALYSIS}\n\n${r.reason} Check the link on the Business page and run the report again.`;
              await save(r.p, titleOf(r.p), text);
            }
          });
        }

        // Evidence: only the website can be collected today. A failure is recorded in the section, it does not fail the report.
        let websiteText: string | null = null;
        let websiteNote = `${NO_ANALYSIS}\n\nNo website address is set for this brand. Add it in the brand profile to get this analysis.`;
        if (url && !sections.website) {
          try {
            websiteText = await d.fetchPage(url);
            if (!websiteText.trim()) {
              websiteText = null;
              websiteNote = `${NO_ANALYSIS}\n\nThe website returned no readable text.`;
            }
          } catch (e) {
            const reason = e instanceof AppError ? e.message : "The website could not be read.";
            websiteNote = `${NO_ANALYSIS}\n\n${reason} Check the address in the brand profile and run the report again.`;
            d.log.warn("website could not be read", { job_id: job.id, org_id: job.org_id });
          }
        }
        const evidence: Evidence = { website: websiteText };

        for (const section of INTELLIGENCE_SECTIONS) {
          const key = section.key as IntelligenceKey;
          if (sections[key]) continue; // already done in an earlier run, or just now

          let text: string;
          if (isSocial(key)) {
            const raw = (socialUrls[key] ?? "").trim();
            text = profileUrl(key, raw)
              ? `${NO_ANALYSIS}\n\nReading ${SOCIAL_PROFILE_LABELS[key]} pages is not set up on the server yet, so there is nothing to analyse here. We did not guess.`
              : noLink(key, raw);
          } else if (key === "website") {
            text = websiteText ? await ai(key, buildIntelligenceSectionPrompt(key, ctx, { evidence, competitors })) : websiteNote;
          } else if (key === "competitors") {
            text = competitors.length ? await ai(key, buildIntelligenceSectionPrompt(key, ctx, { evidence, competitors })) : `${NO_ANALYSIS}\n\nNo competitors have been listed for this brand yet. Add some in the brand profile to get this analysis.`;
          } else if (key === "seo") {
            text = websiteText ? await ai(key, buildIntelligenceSectionPrompt(key, ctx, { evidence, competitors })) : `${NO_ANALYSIS}\n\nThere was no website text to analyse, so no SEO analysis was written.`;
          } else {
            text = await ai(key, buildIntelligenceSectionPrompt(key, ctx, { evidence, competitors }));
          }
          await save(key, section.title, text);
        }

        // The summary only uses sections the model actually wrote.
        const written = Object.fromEntries(Object.entries(sections).filter(([, v]) => !v.startsWith(NO_ANALYSIS)));
        const summary = await ai("summary", buildIntelligenceSummaryPrompt(ctx, written as Partial<Record<IntelligenceKey, string>>));

        // What a trend scan will search for, written once, from the summary. Without it the next step in the chain (Trends)
        // has nothing to be based on, so a failure here fails the report (it says why) instead of finishing without it.
        let topics: string[];
        try {
          const p = buildSearchTopicsPrompt(ctx, summary);
          topics = (
            await generateJson(gateway, {
              orgId: job.org_id, userId: job.created_by, jobId: childId(job.id, "topics"), model, system: p.system, user: p.user, maxOutputTokens: 400,
              validate: (v) => validateSearchTopics(v),
            })
          ).data;
        } catch (e) {
          const why = e instanceof AppError ? e.message : "The model's answer could not be used.";
          throw new AppError("PROVIDER_ERROR", `All sections were written, but the search topics for Trends could not be created. ${why} Run the report again to finish it.`, 502);
        }
        await d.store.finishReport(report.id, job.org_id, summary, topics);
      });
      await heartbeat({ percent: 100, label: "Done" });
      return { output: { reportId: report.id, sections: Object.keys(sections).length }, costCredits };
    } catch (e) {
      const done = Object.keys(sections).length;
      const reason = e instanceof AppError ? e.message : "Something went wrong while writing the report.";
      await d.store.failReport(report.id, job.org_id, `${done} of ${INTELLIGENCE_SECTIONS.length} sections finished. ${reason}`);
      throw e;
    }
  };
}
