import "server-only";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/app-context";

/**
 * A screen someone has "None" on is refused, not only left out of their menu. Used by each screen's layout; what they
 * may change there is still checked by every action and by the database.
 */
export async function requireFeature(feature: string, label: string): Promise<void> {
  const ctx = await getAppContext();
  if (ctx.features.find((f) => f.feature === feature)?.level === "none") {
    redirect(`/no-access?feature=${encodeURIComponent(label)}`);
  }
}
