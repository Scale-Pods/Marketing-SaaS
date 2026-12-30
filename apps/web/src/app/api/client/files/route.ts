import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { RateLimiter, createLogger, enforceRateLimit, AppError } from "@growth-os/shared";
import { createClient } from "@/lib/supabase/server";
import { presignGet } from "@/lib/server-only/r2";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter();
const input = z.object({ id: z.string().uuid() }).strict();
const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status });

/**
 * A client saves one file of a version that was sent to them. The database answers only for such a file, so the id in
 * the address can never reach anything else. The link it sends them on to works for two minutes.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail(401, "UNAUTHORIZED", "Please sign in to continue.");
  const log = createLogger({ request_id: req.headers.get("x-request-id") ?? crypto.randomUUID(), user_id: user.id });
  try {
    enforceRateLimit(limiter, user.id, "read");
    const parsed = input.safeParse(Object.fromEntries(req.nextUrl.searchParams));
    if (!parsed.success) return fail(400, "VALIDATION_ERROR", "That file was not found.");
    const { data, error } = await supabase.rpc("client_file", { p_attachment: parsed.data.id });
    if (error?.code === "P0002") return fail(404, "NOT_FOUND", "That file was not found.");
    const file = data as { path: string; name: string; orgId: string } | null;
    if (error || !file) throw new Error(error?.message ?? "no file came back");
    if (!file.path.startsWith(`org/${file.orgId}/`)) return fail(404, "NOT_FOUND", "That file was not found.");
    const extension = file.path.slice(file.path.lastIndexOf("."));
    return NextResponse.redirect(await presignGet(file.path, 120, file.name.toLowerCase().endsWith(extension) ? file.name : `${file.name}${extension}`), 302);
  } catch (e) {
    if (e instanceof AppError) return fail(e.statusCode, e.code, e.message);
    log.error("client file failed", { error: e instanceof Error ? e.message : String(e) });
    return fail(500, "INTERNAL_ERROR", "Something went wrong. Please try again.");
  }
}
