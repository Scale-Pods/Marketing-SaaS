import { liveRead } from "@/lib/server-only/blog-live";

export const dynamic = "force-dynamic";

/** The posts shown on the website whose key this is, newest first, without their text. */
export const GET = (req: Request) => liveRead(req, null);
