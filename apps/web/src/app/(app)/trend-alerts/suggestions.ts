import type { getAppContext } from "@/lib/app-context";

type Supabase = Awaited<ReturnType<typeof getAppContext>>["supabase"];

/**
 * The chain is Business, Intelligence, Trends, Trend Alerts, Strategy: the keywords a watch could use are the topics in the
 * newest finished report of each brand.
 */
export async function suggestedKeywords(supabase: Supabase, orgId: string): Promise<Record<string, string[]>> {
  const { data } = await supabase.from("intelligence_reports").select("brand_id, search_topics, created_at").eq("org_id", orgId).eq("status", "completed").order("created_at", { ascending: false }).limit(30);
  const byBrand: Record<string, string[]> = {};
  for (const r of (data ?? []) as { brand_id: string; search_topics: string[] | null }[]) {
    if (!byBrand[r.brand_id] && r.search_topics?.length) byBrand[r.brand_id] = r.search_topics;
  }
  return byBrand;
}
