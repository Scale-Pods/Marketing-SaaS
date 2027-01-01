import { AppError, contactLinks, normalizeWebsite, pagesToRead, socialLinks, type WebsiteDetails } from "@growth-os/shared";
import { WEBSITE_MAX_OUTPUT_TOKENS, buildWebsitePrompt, generateJson, toWebsiteWords, type GatewayDeps } from "@growth-os/ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Handler, Logger } from "./runner";
import type { WebPage } from "./web-text";

interface Deps {
  /** The brand's name, or null when the brand is not in this workspace. */
  brandName: (orgId: string, brandId: string) => Promise<string | null>;
  gateway: GatewayDeps;
  model: string;
  /** Fetch a web page with its links (safe against private addresses). */
  fetchPage: (url: string) => Promise<WebPage>;
  log: Logger;
}

export const brandNameFrom = (db: SupabaseClient): Deps["brandName"] => async (orgId, brandId) => {
  const { data, error } = await db.from("brands").select("name").eq("id", brandId).eq("org_id", orgId).maybeSingle();
  if (error) throw new Error(`read brand: ${error.message}`);
  return (data?.name as string | undefined) ?? null;
};

/** Fewer letters than this is a page that shows its words only after loading, or an empty one. */
const ENOUGH = 120;

/**
 * brand.website: reads a company's website and suggests what to write on its business profile. Nothing is saved on the
 * profile here: the result stays on the job until a person has checked it. Links and contact details are taken from the
 * page itself; only the words come from the AI.
 */
export function websiteProfileHandler(d: Deps): Handler {
  return async ({ job, heartbeat }) => {
    if (!job.brand_id) throw new AppError("VALIDATION_ERROR", "This job has no brand.", 400);
    const name = await d.brandName(job.org_id, job.brand_id);
    if (name === null) throw new AppError("NOT_FOUND", "The brand for this job could not be found.", 404);
    const website = normalizeWebsite(String((job.input_ref as { website?: unknown } | null)?.website ?? ""));
    if (!website) throw new AppError("VALIDATION_ERROR", "That website address does not look right. Nothing was charged.", 400);

    await heartbeat({ percent: 10, label: "Opening your website" });
    let home: WebPage;
    try {
      home = await d.fetchPage(website);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      throw new AppError(e.code, `${e.message} Check the address, or fill in the details yourself. Nothing was charged.`, e.statusCode);
    }
    const more = pagesToRead(home.url, home.links);
    if (more.length) await heartbeat({ percent: 30, label: "Reading what you offer" });
    const others = (
      await Promise.all(
        more.map(async (url) => {
          try {
            return [await d.fetchPage(url)];
          } catch (e) {
            // The first page is enough to go on, so the rest are a help and not a condition.
            d.log.warn("a page of the website could not be read", { job_id: job.id, org_id: job.org_id, error: e instanceof Error ? e.message : String(e) });
            return [];
          }
        }),
      )
    ).flat();
    const pages = [home, ...others];
    if (pages.reduce((n, p) => n + p.text.length + p.description.length, 0) < ENOUGH) {
      throw new AppError("VALIDATION_ERROR", "There are not enough words on that website for us to read. Some websites show their words only after loading. Please fill in the details yourself. Nothing was charged.", 400);
    }

    await heartbeat({ percent: 55, label: "Writing your profile" });
    const prompt = buildWebsitePrompt(name, pages);
    const res = await generateJson(d.gateway, {
      orgId: job.org_id, userId: job.created_by, jobId: job.id, model: d.model,
      system: prompt.system, user: prompt.user, maxOutputTokens: WEBSITE_MAX_OUTPUT_TOKENS,
      validate: toWebsiteWords,
    });
    const links = pages.flatMap((p) => p.links);
    const contact = contactLinks(links);
    const output: WebsiteDetails = { ...res.data, website, pages: pages.map((p) => p.url), social_urls: socialLinks(links), contact_email: contact.email, contact_phone: contact.phone };
    d.log.info("website read into a profile", { org_id: job.org_id, job_id: job.id, pages: pages.length });
    return { output, costCredits: res.credits };
  };
}
