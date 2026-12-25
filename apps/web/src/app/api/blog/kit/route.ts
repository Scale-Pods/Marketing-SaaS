import { zipSync, strToU8 } from "fflate";
import { z } from "zod";
import { LIVE_KITS, appBaseUrl, type LiveKit } from "@growth-os/shared";
import { buildLiveKit } from "@growth-os/shared/src/blog-live";
import { withOrg } from "@/lib/api/with-org";

const input = z.object({ kit: z.enum(LIVE_KITS.map((k) => k.id) as [LiveKit, ...LiveKit[]]) }).strict();

/** The files that let a website read its posts by itself. No key is in them. */
export const GET = withOrg({ feature: "blog", level: "view", input }, async (_ctx, { kit }) => {
  const files = buildLiveKit(kit, `${appBaseUrl(process.env.NEXT_PUBLIC_APP_URL)}/api/blog/live`);
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
  return new Response(new Uint8Array(zip), {
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="blog-${kit}.zip"`, "cache-control": "private, no-store" },
  });
});
