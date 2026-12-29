import { z } from "zod";

const nodeEnv = z.enum(["development", "test", "production"]).default("development");

export const webEnvSchema = z
  .object({
    NODE_ENV: nodeEnv,
    NEXT_PUBLIC_APP_URL: z.string().url(),
    NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
    // Required in production; optional locally until a feature needs it.
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
    // Connection string the web server uses to put jobs on the queue (needed from P04).
    DATABASE_URL: z.string().min(1).optional(),
    // Which social provider adapter to use. Must be set explicitly in production.
    SOCIAL_PROVIDER: z.string().optional(),
    // Official-API app keys for SOCIAL_PROVIDER=direct. Each platform shows as "not set up" until its pair is present.
    LINKEDIN_CLIENT_ID: z.string().optional(),
    LINKEDIN_CLIENT_SECRET: z.string().optional(),
    LINKEDIN_API_VERSION: z.string().regex(/^\d{6}$/).optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    // Meta (Facebook Pages + Instagram). Facebook needs META_CONFIG_ID, Instagram needs META_CONFIG_ID_INSTAGRAM.
    META_APP_ID: z.string().optional(),
    META_APP_SECRET: z.string().optional(),
    META_CONFIG_ID: z.string().optional(),
    META_CONFIG_ID_INSTAGRAM: z.string().optional(),
    META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).optional(),
    SOCIAL_WEBHOOK_SECRET: z.string().min(16).optional(),
    // Razorpay (P10). Test-mode keys until launch. All three are server-only secrets; the web app works without them
    // (billing screens say "payments are not set up yet") but checkout and the webhook refuse to run.
    RAZORPAY_KEY_ID: z.string().min(1).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(16).optional(),
    // Optional until the phase that uses them (P04 media, P01 Turnstile).
    NEXT_PUBLIC_MEDIA_DOMAIN: z.string().optional(),
    R2_ACCOUNT_ID: z.string().optional(),
    R2_ACCESS_KEY_ID: z.string().optional(),
    R2_SECRET_ACCESS_KEY: z.string().optional(),
    R2_BUCKET_NAME: z.string().optional(),
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().optional(),
    NEXT_PUBLIC_GOOGLE_AUTH: z.enum(["true", "false"]).optional(),
    TURNSTILE_SITE_KEY: z.string().optional(),
    TURNSTILE_SECRET_KEY: z.string().optional(),
    // The help assistant (OpenAI). Without it the assistant says it is not switched on; everything else works.
    OPENAI_API_KEY: z.string().optional(),
    // Ask AI: each key adds that company's models. OpenAI is also the safety check, so chat needs it.
    ANTHROPIC_API_KEY: z.string().optional(),
    GOOGLE_AI_API_KEY: z.string().optional(),
    // 'fake' answers with a fixed test reply (local screen tests only, ignored in production).
    AI_CHAT_PROVIDER: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && !env.SUPABASE_SERVICE_ROLE_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SUPABASE_SERVICE_ROLE_KEY"],
        message: "Required in production",
      });
    }
  });

export const workerEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  DATABASE_URL: z.string().min(1),
  SOCIAL_PROVIDER: z.string().optional(),
  // Official-API app keys for SOCIAL_PROVIDER=direct. Each platform shows as "not set up" until its pair is present.
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  LINKEDIN_API_VERSION: z.string().regex(/^\d{6}$/).optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_CONFIG_ID: z.string().optional(),
  META_CONFIG_ID_INSTAGRAM: z.string().optional(),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).optional(),
  // Default text model for research jobs (must have a price row in ai_cost_table).
  AI_DEFAULT_TEXT_MODEL: z.string().optional(),
  // Apify key for Reddit, Instagram, YouTube and Google data. Without it those sources show as not available.
  APIFY_TOKEN: z.string().optional(),
  // 'fake' switches on sample trend collectors (never in production).
  TREND_COLLECTORS: z.string().optional(),
  // 'fake' switches on sample sources for Trend Alerts watches (never in production).
  ALERT_COLLECTORS: z.string().optional(),
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  // Needed from P04.
  OPENAI_API_KEY: z.string().optional(),
  GOOGLE_AI_API_KEY: z.string().optional(),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  // Notification email (Amazon SES). Without them emails are marked skipped with a reason, never silently dropped.
  APP_URL: z.string().url().optional(),
  SES_FROM_ADDRESS: z.string().optional(),
  SES_REGION: z.string().optional(),
  SES_CONFIGURATION_SET: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  // 'fake' sends nothing and marks emails sent (never in production).
  EMAIL_PROVIDER: z.string().optional(),
});

export type WebEnv = z.infer<typeof webEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

type RawEnv = Record<string, string | undefined>;

function parseEnv<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, env: RawEnv, label: string): T {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Report variable names and reasons only, never values.
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`Invalid ${label} environment configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}

/** Throws (listing the bad variable names) when the web environment is invalid. */
export function validateWebEnv(env: RawEnv): WebEnv {
  return parseEnv(webEnvSchema, env, "web");
}

/** Throws (listing the bad variable names) when the worker environment is invalid. */
export function validateWorkerEnv(env: RawEnv): WorkerEnv {
  return parseEnv(workerEnvSchema, env, "worker");
}
