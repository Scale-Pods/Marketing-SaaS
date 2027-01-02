import { createServer } from "node:http";
import { PgBoss } from "pg-boss";
import { createClient } from "@supabase/supabase-js";
import {
  JOB_QUEUES,
  QUEUE_NAMES,
  QUEUE_RETRY,
  accountPayloadSchema,
  automationPayloadSchema,
  leadPayloadSchema,
  RESCUE_AFTER_MINUTES,
  ASK_LIMITS, SUPPORT_LIMITS,
  createLogger,
  isJobQueue,
  jobPayloadSchema,
  postPayloadSchema,
  validateWorkerEnv,
  type JobQueueName,
} from "@growth-os/shared";
import { FLOW_CHECK_SECONDS, workOptions } from "./polling";
import { removeRetiredQueues } from "./retired-queues";
import { runJob, type Handler } from "./runner";
import { supabaseJobStore } from "./store";
import { dummyHandler } from "./handlers/dummy";
import { mediaNormalizeHandler } from "./handlers/media-normalize";
import { r2FromEnv } from "./r2";
import { DirectSocialProvider, getSocialProvider, type SocialPlatform } from "@growth-os/social";
import { publishPost } from "./publish";
import { supabaseHealthStore, supabasePublishStore } from "./publish-store";
import { runHealthCheck } from "./health-check";
import { cleanupExpiredPendingSelections } from "./meta-pending";
import { syncAccountAnalytics } from "./analytics";
import { supabaseAnalyticsStore } from "./analytics-store";
import { supabaseCommentStore, supabaseCredentialStore } from "@growth-os/db";
import { commentsReadHandler, sendLeadDm, syncAutomationComments } from "./comments";
import { supabaseCommentsStore, supabaseReadStore } from "./comments-store";
import { currentModel } from "@growth-os/ai";
import { aiMakers, buildGatewayDeps, buildMeteredDeps, DEFAULT_TEXT_MODEL } from "./research/ai-deps";
import { alertsRunHandler } from "./alerts/run";
import { runDigest } from "./alerts/digest";
import { supabaseAlertsStore, supabaseDigestStore } from "./alerts/store";
import { watchCollectorsFromEnv } from "./alerts/collectors";
import { collectorsFromEnv } from "./research/collectors";
import { supabaseResearchStore } from "./research/store";
import { intelligenceHandler } from "./research/intelligence";
import { socialReaderFromEnv } from "./research/social-profiles";
import { strategyHandler, strategySectionHandler } from "./research/strategy";
import { trendScanHandler } from "./research/trends";
import { fetchPage, fetchPageText, safePostJson } from "./web-text";
import { brandNameFrom, websiteProfileHandler } from "./website-profile";
import { supabaseStudioChain, supabaseStudioStore } from "./studio/store";
import { buildImageDeps } from "./studio/ai-deps";
import { studioBriefHandler, studioGenerateHandler } from "./studio/handlers";
import { postComposer } from "./render/design";
import { contentReviseHandler, supabaseReviseStore } from "./review/handlers";
import { blogDraftHandler, supabaseBlogStore } from "./blog/handlers";
import { analyticsInsightsHandler, supabaseInsightsStore } from "./insights";
import { blogPublishHandler, supabaseBlogPublishStore } from "./blog/publish";
import { emailSenderFromEnv } from "./notify/email";
import { supabaseEmailStore, sweepEmails } from "./notify/send";
import { join } from "node:path";
import { BrowserPool } from "./render/browser";
import { CREATE_STEPS, POST_STEPS, REPEAT_STEPS, planRunner } from "./plan-run";
import { createIdeasHandler } from "./create/handler";
import { carouselReviseHandler, studioReviseHandler, supabaseChangeStore } from "./studio/change";
import { supabaseCreateStore } from "./create/store";
import { carouselRenderer } from "./render/carousel";
import { supabaseCarouselStore } from "./render/store";
import { carouselOutlineHandler, carouselRenderHandler } from "./render/handlers";
import { supabaseVideoStore } from "./video/store";
import { buildVideoDeps } from "./video/ai-deps";
import { toolsFromEnv } from "./video/ffmpeg";
import { videoGenerateHandler, videoMotionHandler, videoStoryboardHandler } from "./video/handlers";
import { AppError } from "@growth-os/shared";
import { dataExportHandler, supabaseExportStore } from "./export/handler";
import { runWorkspaceMaintenance, supabaseMaintenanceStore } from "./export/maintenance";

const log = createLogger({ service: "worker" });

/** Queues that call AI providers and are limited per organization. */
const GATED_QUEUES = new Set<string>([QUEUE_NAMES.AI_TEXT, QUEUE_NAMES.AI_IMAGE, QUEUE_NAMES.AI_VIDEO, QUEUE_NAMES.TRENDS_SCAN, QUEUE_NAMES.ALERTS_RUN]);

/** One queue can carry several kinds of job (ai.text does). Route by the job's kind; an unknown kind fails with a reason. */
function byKind(map: Record<string, Handler>): Handler {
  return async (ctx) => {
    const h = map[ctx.job.kind];
    if (!h) throw new AppError("INTERNAL_ERROR", `This worker cannot run "${ctx.job.kind}" jobs.`, 500);
    return h(ctx);
  };
}


/** A readable message for anything thrown (handles AggregateError, Error.cause, and plain DB objects). */
function describeError(e: unknown, depth = 0): string {
  if (depth > 3) return "nested error";
  if (e instanceof Error) {
    const ext = e as Error & { code?: unknown; cause?: unknown; errors?: unknown };
    const parts: string[] = [];
    if (e.message) {
      parts.push(e.message);
    } else if (e.name) {
      parts.push(e.name);
    }
    if (ext.code !== undefined && ext.code !== null && String(ext.code)) {
      parts.push(`code=${String(ext.code)}`);
    }
    if (Array.isArray(ext.errors) && ext.errors.length > 0) {
      const inner = ext.errors.map((item) => describeError(item, depth + 1)).filter(Boolean);
      if (inner.length > 0) parts.push(`errors=[${inner.join("; ")}]`);
    }
    if (ext.cause !== undefined) {
      parts.push(`cause=${describeError(ext.cause, depth + 1)}`);
    }
    return parts.join(" | ") || e.name || "Error";
  }
  if (e && typeof e === "object") {
    const o = e as { message?: unknown; code?: unknown };
    if (typeof o.message === "string") return o.code ? `${o.message} (${String(o.code)})` : o.message;
    try {
      return JSON.stringify(e).slice(0, 500);
    } catch {
      return "unknown error";
    }
  }
  return String(e);
}

async function main() {
  // Fails loudly: a missing variable stops the process before any job can run.
  const env = validateWorkerEnv(process.env);
  log.info("environment validated");

  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const store = supabaseJobStore(db);
  const objects = r2FromEnv(process.env);
  // Say at startup whether files can be saved, instead of finding out after paying for a picture.
  void objects.put("system/worker-write-check.txt", Buffer.from(new Date().toISOString()), "text/plain").then(
    () => log.info("file storage check: ok"),
    (e: unknown) => log.error(`file storage check failed: ${e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : "unknown"}`),
  );
  /** Handlers by queue. Later phases add theirs here; a queue without a handler is not consumed. */
  const gateway = buildGatewayDeps(db, process.env);
  const research = supabaseResearchStore(db);
  // A server setting may still name a model that is being shut down.
  const model = currentModel(process.env.AI_DEFAULT_TEXT_MODEL || DEFAULT_TEXT_MODEL);
  const researchDeps = { store: research, gateway, model, now: () => new Date(), log };
  // Few connections on purpose: the database gateway allows 15 clients in total, shared by every worker copy (two run
  // side by side during a deploy) and the web app. PGBOSS_MAX_CONNECTIONS can raise it on a bigger database plan.
  const maxConnections = Math.max(2, Math.min(20, Number(process.env.PGBOSS_MAX_CONNECTIONS) || 4));
  // Check intervals are deliberate: every check is database egress. See polling.ts.
  const boss = new PgBoss({ connectionString: env.DATABASE_URL, max: maxConnections, flowIntervalSeconds: FLOW_CHECK_SECONDS });
  const studio = supabaseStudioStore(db);
  const carousels = supabaseCarouselStore(db);
  // One persistent browser for every render; restarted automatically, closed on shutdown.
  const browsers = new BrowserPool(process.env, log);
  const fontsDir = join(__dirname, "..", "assets", "fonts");
  const videos = supabaseVideoStore(db);
  const mediaTools = toolsFromEnv(process.env);
  const videoDeps = buildVideoDeps(db, process.env, mediaTools);
  const media = { store: videos, objects, pool: browsers, tools: mediaTools, fontsDir, video: videoDeps, log };
  // Making a plan's posts by itself: after each finished step, and once a minute, the database says what comes next.
  // The next plan of a brand that repeats, a plan made from nothing in one go, and a post from the Create screen work the same way.
  const planSteps = (steps: ReadonlySet<string>, fn: "plan_run_next" | "plan_repeat_next" | "plan_build_next" | "create_next") =>
    planRunner({
      steps,
      next: async (a) => {
        const { data, error } = await db.rpc(fn, a.jobId ? { p_job: a.jobId } : {});
        if (error) throw new Error(error.message);
        return (data ?? []) as { kind: string; job_id: string }[];
      },
      send: async (queue, jobId) => {
        if (!(await boss.send(queue, { jobId }, { ...QUEUE_RETRY }))) throw new Error("not queued");
      },
      log,
    });
  const plans = [planSteps(POST_STEPS, "plan_run_next"), planSteps(REPEAT_STEPS, "plan_repeat_next"), planSteps(REPEAT_STEPS, "plan_build_next"), planSteps(CREATE_STEPS, "create_next")];
  const studioChain = supabaseStudioChain(db, async (queue, jobId) => {
    const id = await boss.send(queue, { jobId }, { ...QUEUE_RETRY });
    if (!id) throw new Error("not queued");
  });
  // Changing a finished post by saying what to change.
  const changes = supabaseChangeStore(db, async (queue, jobId) => {
    if (!(await boss.send(queue, { jobId }, { ...QUEUE_RETRY }))) throw new Error("not queued");
  });
  const collectors = collectorsFromEnv({ NODE_ENV: process.env.NODE_ENV, TREND_COLLECTORS: process.env.TREND_COLLECTORS, APIFY_TOKEN: process.env.APIFY_TOKEN });
  // Fails at startup in production if SOCIAL_PROVIDER is not chosen (never falls back to the fake there).
  const provider = getSocialProvider(process.env, { credentials: supabaseCredentialStore(db) });
  log.info("social provider", { provider: provider.name, platforms: provider instanceof DirectSocialProvider ? provider.platforms : undefined });

  const HANDLERS: Partial<Record<JobQueueName, Handler>> = {
    [QUEUE_NAMES.SYSTEM_DUMMY]: dummyHandler,
    [QUEUE_NAMES.MEDIA_NORMALIZE]: byKind({
      "media.normalize": mediaNormalizeHandler(db, objects),
      "blog.publish": blogPublishHandler({ store: supabaseBlogPublishStore(db, objects), log }),
      "comments.read": commentsReadHandler({ store: supabaseReadStore(db), comments: supabaseCommentStore(db), provider, log }),
      "data.export": dataExportHandler({ store: supabaseExportStore(db), files: objects, now: () => new Date(), log }),
    }),
    [QUEUE_NAMES.AI_TEXT]: byKind({
      "intelligence.generate": intelligenceHandler({
        store: research,
        gateway,
        model,
        fetchPage: (u) => fetchPageText(u),
        social: socialReaderFromEnv({ NODE_ENV: process.env.NODE_ENV, TREND_COLLECTORS: process.env.TREND_COLLECTORS, APIFY_TOKEN: process.env.APIFY_TOKEN }),
        log,
      }),
      "strategy.generate": strategyHandler(researchDeps),
      "strategy.regenerate_section": strategySectionHandler(researchDeps),
      "studio.brief": studioBriefHandler({ store: studio, gateway, model, log, chain: studioChain }),
      "carousel.outline": carouselOutlineHandler({ store: carousels, gateway, model, log }),
      "studio.revise": studioReviseHandler({ store: changes, gateway, model, log }),
      "carousel.revise": carouselReviseHandler({ store: changes, gateway, model, log }),
      "video.storyboard": videoStoryboardHandler({ store: videos, gateway, model, log }),
      "content.revise": contentReviseHandler({ store: supabaseReviseStore(db), gateway, model, log }),
      "blog.draft": blogDraftHandler({ store: supabaseBlogStore(db), gateway, model, log }),
      "brand.website": websiteProfileHandler({ brandName: brandNameFrom(db), gateway, model, fetchPage: (u) => fetchPage(u), log }),
      "create.ideas": createIdeasHandler({ store: supabaseCreateStore(db), objects, gateway, model, log }),
      "analytics.insights": analyticsInsightsHandler({ store: supabaseInsightsStore(db), gateway, model, log }),
    }),
    [QUEUE_NAMES.RENDER_CAROUSEL]: byKind({
      "carousel.render": carouselRenderHandler({ store: carousels, renderer: carouselRenderer(browsers, { ffmpegBin: process.env.FFMPEG_BIN }), objects, fontsDir, log }),
    }),
    [QUEUE_NAMES.AI_VIDEO]: byKind({ "video.generate": videoGenerateHandler(media) }),
    [QUEUE_NAMES.RENDER_VIDEO]: byKind({ "video.motion": videoMotionHandler({ ...media, renderer: carouselRenderer(browsers, { ffmpegBin: process.env.FFMPEG_BIN }) }) }),
    [QUEUE_NAMES.AI_IMAGE]: byKind({
      "studio.generate": studioGenerateHandler({ store: studio, images: buildImageDeps(db, process.env), objects, log, chain: studioChain, compose: postComposer(browsers, fontsDir) }),
    }),
    [QUEUE_NAMES.TRENDS_SCAN]: trendScanHandler({ store: research, gateway, model, collectors, log }),
    [QUEUE_NAMES.ALERTS_RUN]: alertsRunHandler({
      store: supabaseAlertsStore(db),
      metered: buildMeteredDeps(db, process.env),
      textModel: model,
      embedModel: "text-embedding-3-small",
      collectors: watchCollectorsFromEnv({ NODE_ENV: process.env.NODE_ENV, ALERT_COLLECTORS: process.env.ALERT_COLLECTORS, APIFY_TOKEN: process.env.APIFY_TOKEN }),
      post: (url, body) => safePostJson(url, body),
      now: () => new Date(),
      log,
    }),
  };

  boss.on("error", (e: unknown) => log.error("queue error", { error: describeError(e) }));
  await boss.start();

  for (const name of [
    ...JOB_QUEUES,
    QUEUE_NAMES.SYSTEM_RESCUE,
    QUEUE_NAMES.SYSTEM_RECONCILE,
    QUEUE_NAMES.BILLING_ENFORCE,
    QUEUE_NAMES.WORKSPACE_MAINTENANCE,
    QUEUE_NAMES.PUBLISH_SCHEDULER,
    QUEUE_NAMES.PUBLISH_POST,
    QUEUE_NAMES.SOCIAL_TOKEN_CHECK,
    QUEUE_NAMES.META_PENDING_CLEANUP,
    QUEUE_NAMES.ALERTS_SCHEDULER,
    QUEUE_NAMES.ALERTS_DIGEST,
    QUEUE_NAMES.NOTIFY_SEND,
    QUEUE_NAMES.ANALYTICS_SCHEDULER,
    QUEUE_NAMES.ANALYTICS_SYNC,
    QUEUE_NAMES.COMMENTS_SCHEDULER,
    QUEUE_NAMES.COMMENTS_DM,
    QUEUE_NAMES.COMMENTS_SYNC,
  ]) {
    await boss.createQueue(name, QUEUE_RETRY);
  }
  await removeRetiredQueues(boss, log);

  let shuttingDown = false;
  let inFlight = 0;

  for (const name of JOB_QUEUES) {
    const handler = HANDLERS[name];
    if (!handler) {
      log.info("no handler yet, queue not consumed", { queue: name });
      continue;
    }
    await boss.work<{ jobId?: string }>(name, workOptions(name), async (jobs) => {
      for (const j of jobs) {
        if (shuttingDown) throw new Error("worker is shutting down");
        const parsed = jobPayloadSchema.safeParse(j.data);
        if (!parsed.success) {
          // A malformed payload can never succeed. Log it and drop it (nothing to write to: no job id).
          log.error("invalid job payload, dropped", { queue: name, queue_job_id: j.id });
          continue;
        }
        inFlight++;
        try {
          const outcome = await runJob(
            {
              store,
              log,
              requeue: async (jobId, delaySeconds) => {
                await boss.send(name, { jobId }, { startAfter: delaySeconds });
              },
            },
            // retryCount counts retries already made; the queue's retryLimit is the last allowed number.
            { jobId: parsed.data.jobId, gated: GATED_QUEUES.has(name), attempt: { isLast: j.retryCount >= QUEUE_RETRY.retryLimit } },
            handler,
          );
          if (outcome === "done" || outcome === "failed") for (const p of plans) await p.after(name, parsed.data.jobId);
        } finally {
          inFlight--;
        }
      }
    });
    log.info("consuming queue", { queue: name });
  }

  // "I am running, and these are the AIs I can reach", for the Platform screen and the AI choice. A failure is logged and never stops the work it rides with.
  const heartbeat = async () => {
    const { error } = await db.rpc("worker_heartbeat", { p_ai_makers: aiMakers(process.env) });
    if (error) log.warn("could not record the heartbeat", { error: error.message });
  };

  await heartbeat();

  // Rescue: every minute, fail running jobs with no heartbeat and give their credits back.
  await boss.work(QUEUE_NAMES.SYSTEM_RESCUE, workOptions(QUEUE_NAMES.SYSTEM_RESCUE), async () => {
    await heartbeat();
    const { data, error } = await db.rpc("rescue_stuck_jobs", { p_minutes: RESCUE_AFTER_MINUTES });
    if (error) throw new Error(`rescue failed: ${error.message}`);
    if (typeof data === "number" && data > 0) log.warn("rescued stuck jobs", { count: data });
    // Posts stuck in `publishing`: back to scheduled (up to 3 tries), then failed. A post already sent is never resent.
    const posts = await db.rpc("rescue_stuck_posts", { p_minutes: RESCUE_AFTER_MINUTES });
    if (posts.error) throw new Error(`post rescue failed: ${posts.error.message}`);
    if (typeof posts.data === "number" && posts.data > 0) log.warn("rescued stuck posts", { count: posts.data });
    for (const p of plans) await p.tick();
  });
  await boss.schedule(QUEUE_NAMES.SYSTEM_RESCUE, "* * * * *");

  // Daily reconciliation: a negative balance must never exist.
  await boss.work(QUEUE_NAMES.SYSTEM_RECONCILE, workOptions(QUEUE_NAMES.SYSTEM_RECONCILE), async () => {
    const { data, error } = await db.rpc("credits_reconcile");
    if (error) throw new Error(`reconcile failed: ${error.message}`);
    if (Array.isArray(data) && data.length > 0) log.error("NEGATIVE CREDIT BALANCE FOUND", { orgs: data.length });
  });
  await boss.schedule(QUEUE_NAMES.SYSTEM_RECONCILE, "0 3 * * *");

  // Hourly: a trial that ended without a plan, and a payment grace period that ran out, become read-only
  // (nothing is ever deleted for non-payment), and yearly plans get each further month's credits.
  await boss.work(QUEUE_NAMES.BILLING_ENFORCE, workOptions(QUEUE_NAMES.BILLING_ENFORCE), async () => {
    const { data, error } = await db.rpc("billing_enforce_expiry");
    if (error) throw new Error(`billing expiry failed: ${error.message}`);
    if (typeof data === "number" && data > 0) log.warn("workspaces moved to read-only", { count: data });
    const monthly = await db.rpc("billing_grant_monthly_credits");
    if (monthly.error) throw new Error(`monthly credits for yearly plans failed: ${monthly.error.message}`);
    if (typeof monthly.data === "number" && monthly.data > 0) log.info("monthly credits granted on yearly plans", { count: monthly.data });
  });
  await boss.schedule(QUEUE_NAMES.BILLING_ENFORCE, "0 * * * *");

  // Hourly: remove export files after their 7 days, and delete workspaces whose 30-day wait is over (files first,
  // then rows). A problem with one item never stops the others; any failure fails the run so it shows.
  await boss.work(QUEUE_NAMES.WORKSPACE_MAINTENANCE, workOptions(QUEUE_NAMES.WORKSPACE_MAINTENANCE), async () => {
    const summary = await runWorkspaceMaintenance({
      store: supabaseMaintenanceStore(db),
      files: objects,
      log,
      platforms: provider.revokeAccount
        ? { name: provider.name, revoke: (a) => provider.revokeAccount!({ socialAccountId: a.socialAccountId, providerAccountId: a.providerAccountId, platform: a.platform as SocialPlatform }) }
        : undefined,
    });
    if (summary.exportsExpired > 0 || summary.workspacesDeleted > 0) {
      log.warn("workspace maintenance", { exports_expired: summary.exportsExpired, workspaces_deleted: summary.workspacesDeleted });
    }
    // Help assistant chats and messages to our team are kept for a set time only.
    const purged = await db.rpc("support_purge", { p_days: SUPPORT_LIMITS.retentionDays });
    if (purged.error) summary.failures.push(`old help chats were not removed: ${purged.error.message}`);
    else if (typeof purged.data === "number" && purged.data > 0) log.info("old help chats removed", { messages: purged.data });
    // Ask AI answers that never finished: their held credits are given back.
    const stuck = await db.rpc("ai_chat_rescue", { p_minutes: ASK_LIMITS.staleMinutes });
    if (stuck.error) summary.failures.push(`stuck chat answers were not closed: ${stuck.error.message}`);
    else if (typeof stuck.data === "number" && stuck.data > 0) log.warn("chat answers closed and their credits returned", { count: stuck.data });
    // Task rules: overdue reminders. The database decides who is due one and never sends the same one twice.
    const reminded = await db.rpc("task_rules_remind");
    if (reminded.error) summary.failures.push(`overdue reminders were not sent: ${reminded.error.message}`);
    else if (typeof reminded.data === "number" && reminded.data > 0) log.info("overdue reminders sent", { tasks: reminded.data });
    if (summary.failures.length > 0) throw new Error(`workspace maintenance had ${summary.failures.length} problem(s): ${summary.failures.join("; ").slice(0, 800)}`);
  });
  await boss.schedule(QUEUE_NAMES.WORKSPACE_MAINTENANCE, "20 * * * *");

  // ---- Publishing -------------------------------------------------------------------------------
  const publishStore = supabasePublishStore(db, objects);

  // Every minute: claim due posts atomically (no two workers can take the same post) and queue each one.
  await boss.work(QUEUE_NAMES.PUBLISH_SCHEDULER, workOptions(QUEUE_NAMES.PUBLISH_SCHEDULER), async () => {
    const { data, error } = await db.rpc("claim_due_posts", { p_limit: 50 });
    if (error) throw new Error(`claim failed: ${error.message}`);
    for (const row of data ?? []) {
      try {
        await boss.send(QUEUE_NAMES.PUBLISH_POST, { postId: row.id }, { ...QUEUE_RETRY });
      } catch (e) {
        // The row stays `publishing`; the rescue job returns it to the schedule. Never ignored: logged with ids.
        log.error("could not queue a claimed post", { post_id: row.id, org_id: row.org_id, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if ((data?.length ?? 0) > 0) log.info("claimed due posts", { count: data?.length });
  });
  await boss.schedule(QUEUE_NAMES.PUBLISH_SCHEDULER, "* * * * *");

  await boss.work<{ postId?: string }>(QUEUE_NAMES.PUBLISH_POST, workOptions(QUEUE_NAMES.PUBLISH_POST), async (jobs) => {
    for (const j of jobs) {
      if (shuttingDown) throw new Error("worker is shutting down");
      const parsed = postPayloadSchema.safeParse(j.data);
      if (!parsed.success) {
        log.error("invalid publish payload, dropped", { queue_job_id: j.id });
        continue;
      }
      inFlight++;
      try {
        await publishPost({ store: publishStore, provider, now: () => new Date(), log }, parsed.data.postId);
      } finally {
        inFlight--;
      }
    }
  });

  // Daily: is each connected account's login still valid?
  await boss.work(QUEUE_NAMES.SOCIAL_TOKEN_CHECK, workOptions(QUEUE_NAMES.SOCIAL_TOKEN_CHECK), async () => {
    const summary = await runHealthCheck({ store: supabaseHealthStore(db), provider, log });
    log.info("channel health check done", summary);
  });
  await boss.schedule(QUEUE_NAMES.SOCIAL_TOKEN_CHECK, "0 4 * * *");

  // Every 15 minutes: remove unfinished Facebook / Instagram "choose your Page" steps and their stored login.
  await boss.work(QUEUE_NAMES.META_PENDING_CLEANUP, workOptions(QUEUE_NAMES.META_PENDING_CLEANUP), async () => {
    const summary = await cleanupExpiredPendingSelections(db, log);
    if (summary.deleted + summary.errors > 0) {
      log.info("meta pending cleanup done", summary);
    }
  });
  await boss.schedule(QUEUE_NAMES.META_PENDING_CLEANUP, "*/15 * * * *");

  // ---- Analytics ---------------------------------------------------------------------------------
  const analyticsStore = supabaseAnalyticsStore(db);

  // Every minute: claim the channels that are due (every 12 hours, or at once after "Refresh now").
  await boss.work(QUEUE_NAMES.ANALYTICS_SCHEDULER, workOptions(QUEUE_NAMES.ANALYTICS_SCHEDULER), async () => {
    const { data, error } = await db.rpc("claim_due_analytics", { p_limit: 20 });
    if (error) throw new Error(`claim analytics failed: ${error.message}`);
    for (const row of data ?? []) {
      try {
        await boss.send(QUEUE_NAMES.ANALYTICS_SYNC, { accountId: row.social_account_id }, { ...QUEUE_RETRY });
      } catch (e) {
        log.error("could not queue an analytics sync", { account_id: row.social_account_id, org_id: row.org_id, error: describeError(e) });
        await analyticsStore.finish(row.social_account_id, false, 0, "The update could not be queued. It will be tried again.");
      }
    }
  });
  await boss.schedule(QUEUE_NAMES.ANALYTICS_SCHEDULER, "* * * * *");

  await boss.work<{ accountId?: string }>(QUEUE_NAMES.ANALYTICS_SYNC, workOptions(QUEUE_NAMES.ANALYTICS_SYNC), async (jobs) => {
    for (const j of jobs) {
      if (shuttingDown) throw new Error("worker is shutting down");
      const parsed = accountPayloadSchema.safeParse(j.data);
      if (!parsed.success) {
        log.error("invalid analytics payload, dropped", { queue_job_id: j.id });
        continue;
      }
      inFlight++;
      try {
        await syncAccountAnalytics({ store: analyticsStore, provider, now: () => new Date(), log }, parsed.data.accountId);
      } finally {
        inFlight--;
      }
    }
  });

  // ---- Comment automations -----------------------------------------------------------------------
  const commentsStore = supabaseCommentsStore(db);
  const commentStore = supabaseCommentStore(db);

  // Every minute: claim the private messages waiting to go and the "Sync comments now" requests.
  await boss.work(QUEUE_NAMES.COMMENTS_SCHEDULER, workOptions(QUEUE_NAMES.COMMENTS_SCHEDULER), async () => {
    const leads = await db.rpc("claim_pending_leads", { p_limit: 20 });
    if (leads.error) throw new Error(`claim leads failed: ${leads.error.message}`);
    for (const row of leads.data ?? []) {
      try {
        await boss.send(QUEUE_NAMES.COMMENTS_DM, { leadId: row.lead_id }, { ...QUEUE_RETRY });
      } catch (e) {
        log.error("could not queue a private message", { lead_id: row.lead_id, org_id: row.org_id, error: describeError(e) });
        await commentsStore.finishLead(row.lead_id, { outcome: "retry", error: "The message could not be queued. It will be tried again.", retrySeconds: 60 });
      }
    }
    const syncs = await db.rpc("claim_comment_syncs", { p_limit: 10 });
    if (syncs.error) throw new Error(`claim comment syncs failed: ${syncs.error.message}`);
    for (const row of syncs.data ?? []) {
      try {
        await boss.send(QUEUE_NAMES.COMMENTS_SYNC, { automationId: row.automation_id }, { ...QUEUE_RETRY });
      } catch (e) {
        log.error("could not queue a comment sync", { automation_id: row.automation_id, org_id: row.org_id, error: describeError(e) });
        await commentsStore.finishSync(row.automation_id, "The sync could not be queued. Try again.");
      }
    }
  });
  await boss.schedule(QUEUE_NAMES.COMMENTS_SCHEDULER, "* * * * *");

  await boss.work<{ leadId?: string }>(QUEUE_NAMES.COMMENTS_DM, workOptions(QUEUE_NAMES.COMMENTS_DM), async (jobs) => {
    for (const j of jobs) {
      if (shuttingDown) throw new Error("worker is shutting down");
      const parsed = leadPayloadSchema.safeParse(j.data);
      if (!parsed.success) {
        log.error("invalid message payload, dropped", { queue_job_id: j.id });
        continue;
      }
      inFlight++;
      try {
        await sendLeadDm({ store: commentsStore, provider, log }, parsed.data.leadId);
      } finally {
        inFlight--;
      }
    }
  });

  await boss.work<{ automationId?: string }>(QUEUE_NAMES.COMMENTS_SYNC, workOptions(QUEUE_NAMES.COMMENTS_SYNC), async (jobs) => {
    for (const j of jobs) {
      if (shuttingDown) throw new Error("worker is shutting down");
      const parsed = automationPayloadSchema.safeParse(j.data);
      if (!parsed.success) {
        log.error("invalid comment sync payload, dropped", { queue_job_id: j.id });
        continue;
      }
      inFlight++;
      try {
        await syncAutomationComments({ store: commentsStore, comments: commentStore, provider, log }, parsed.data.automationId);
      } finally {
        inFlight--;
      }
    }
  });

  // ---- Trend Alerts -----------------------------------------------------------------------------
  // Every 5 minutes: claim the watches that are due (each at most once per interval; over-budget watches stop themselves).
  await boss.work(QUEUE_NAMES.ALERTS_SCHEDULER, workOptions(QUEUE_NAMES.ALERTS_SCHEDULER), async () => {
    const { data, error } = await db.rpc("claim_due_watches", { p_limit: 25 });
    if (error) throw new Error(`claim watches failed: ${error.message}`);
    for (const row of data ?? []) {
      try {
        await boss.send(QUEUE_NAMES.ALERTS_RUN, { jobId: row.job_id }, { ...QUEUE_RETRY });
      } catch (e) {
        // Fail the claimed run now, with a reason, instead of leaving it "running" until the rescue job.
        const message = "The check could not be queued. It will be tried again at the next interval.";
        log.error("could not queue a watch check", { job_id: row.job_id, org_id: row.org_id, error: e instanceof Error ? e.message : String(e) });
        await db.from("jobs").update({ status: "failed", error_code: "QUEUE_UNAVAILABLE", error_message: message, finished_at: new Date().toISOString() }).eq("id", row.job_id);
        await db.from("trend_watch_runs").update({ status: "failed", error_message: message, finished_at: new Date().toISOString() }).eq("id", row.run_id);
      }
    }
  });
  await boss.schedule(QUEUE_NAMES.ALERTS_SCHEDULER, "*/5 * * * *");

  // Digests: queued stories are sent as one message per rule, daily and weekly at 09:00 UTC.
  await boss.work<{ period?: string }>(QUEUE_NAMES.ALERTS_DIGEST, workOptions(QUEUE_NAMES.ALERTS_DIGEST), async (jobs) => {
    for (const j of jobs) {
      const period = j.data?.period === "weekly" ? "weekly" : "daily";
      const summary = await runDigest({ store: supabaseDigestStore(db), post: (url, body) => safePostJson(url, body), log }, period);
      log.info("digest sent", { period, ...summary });
    }
  });
  await boss.schedule(QUEUE_NAMES.ALERTS_DIGEST, "0 9 * * *", { period: "daily" }, { key: "daily", tz: "UTC" });
  await boss.schedule(QUEUE_NAMES.ALERTS_DIGEST, "0 9 * * 1", { period: "weekly" }, { key: "weekly", tz: "UTC" });

  // ---- Notification email -------------------------------------------------------------------------
  // Every minute: send the emails that notifications queued (in-app rows already exist; this is the email half).
  const emailSender = emailSenderFromEnv(process.env);
  log.info("notification email", { provider: emailSender ? "configured" : "not configured (emails are marked skipped)" });
  await boss.work(QUEUE_NAMES.NOTIFY_SEND, workOptions(QUEUE_NAMES.NOTIFY_SEND), async () => {
    const s = await sweepEmails({ store: supabaseEmailStore(db), sender: emailSender, appUrl: process.env.APP_URL ?? null, log });
    if (s.sent + s.failed + s.skipped > 0) log.info("notification emails", { ...s });
  });
  await boss.schedule(QUEUE_NAMES.NOTIFY_SEND, "* * * * *");

  // Health endpoint for Railway.
  const port = Number(process.env.PORT ?? 8080);
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(shuttingDown ? 503 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: !shuttingDown, inFlight }));
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(port, () => log.info("health endpoint listening", { port }));

  // Graceful shutdown: stop taking new jobs, let the current ones finish.
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("shutting down", { signal, inFlight });
    server.close();
    await boss.stop({ graceful: true, timeout: 30_000 });
    await browsers.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await heartbeat();
  log.info("worker ready", { queues: JOB_QUEUES.filter((q) => isJobQueue(q) && HANDLERS[q]) });
}

main().catch((err: unknown) => {
  log.error("fatal error during startup", { error: describeError(err) });
  process.exit(1);
});
