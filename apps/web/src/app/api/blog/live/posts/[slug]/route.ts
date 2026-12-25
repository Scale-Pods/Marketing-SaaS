import { liveRead } from "@/lib/server-only/blog-live";

export const dynamic = "force-dynamic";

/** One post shown on the website whose key this is. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  return liveRead(req, (await params).slug);
}
