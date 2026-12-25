import { createLogger } from "@growth-os/shared";
import { callerIp, tooMany } from "@/lib/server-only/blog-live";
import { presignGet } from "@/lib/server-only/r2";
import { createAdminClient } from "@/lib/server-only/supabase-admin";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const none = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/**
 * A lasting address for a picture in a post shown on a customer's own website. Anyone may look, as on any website; the
 * picture itself stays in the private bucket and is handed out by a link that runs out.
 */
export async function GET(req: Request, { params }: { params: Promise<{ site: string; picture: string }> }) {
  const { site, picture } = await params;
  if (tooMany(`picture:${callerIp(req)}`, 600)) return none(429);
  if (!UUID.test(site) || !UUID.test(picture)) return none(404);
  const { data: path, error } = await createAdminClient().rpc("blog_live_picture", { p_site: site, p_asset: picture });
  if (error) {
    createLogger().error("a blog picture could not be looked up", { error: error.message });
    return none(500);
  }
  if (!path) return none(404);
  // The redirect is kept for less time than the link lives, so a kept redirect never leads to a dead one.
  return new Response(null, { status: 302, headers: { location: await presignGet(path, 86_400), "cache-control": "public, max-age=3600" } });
}
