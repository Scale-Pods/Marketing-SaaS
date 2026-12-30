import "server-only";
import { headers } from "next/headers";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { z } from "zod";
import { AppError, RateLimiter, assertNoOrgInInput, createLogger, enforceRateLimit, type Logger } from "@growth-os/shared";
import type { Database } from "@growth-os/db";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/api/with-org";

/**
 * Server actions for someone who is not a member of any workspace: a client. There is no workspace to resolve here;
 * the database works it out from the task or project named, and checks this person was shown it.
 */
export interface UserContext {
  user: User;
  supabase: SupabaseClient<Database>;
  log: Logger;
}

const limiter = new RateLimiter();

export function withUserAction<S extends z.ZodTypeAny, T>(schema: S, handler: (ctx: UserContext, input: z.infer<S>) => Promise<T>) {
  return async (raw: unknown): Promise<ActionResult<T>> => {
    let log: Logger | undefined;
    try {
      const requestId = (await headers()).get("x-request-id") ?? crypto.randomUUID();
      const supabase = await createClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error || !user) throw new AppError("UNAUTHORIZED", "Please sign in to continue.", 401);
      log = createLogger({ request_id: requestId, user_id: user.id });
      enforceRateLimit(limiter, user.id, "write");
      assertNoOrgInInput(raw);
      const parsed = schema.safeParse(raw);
      if (!parsed.success) throw new AppError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Check what you typed.", 400);
      return { ok: true, data: await handler({ user, supabase, log }, parsed.data) };
    } catch (e) {
      if (!(e instanceof AppError)) (log ?? createLogger()).error("unhandled error", { error: e instanceof Error ? e.message : String(e) });
      const known = e instanceof AppError ? e : new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500);
      return { ok: false, error: { code: known.code, message: known.message } };
    }
  };
}
