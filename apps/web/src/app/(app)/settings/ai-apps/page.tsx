import { getAppContext } from "@/lib/app-context";
import { mcpUrl } from "@/lib/server-only/ai-apps";
import { PageHeader } from "@/components/ui/PageHeader";
import { AiAppsView } from "@/components/ai-apps/AiAppsView";

export const dynamic = "force-dynamic";

export default async function AiAppsPage() {
  const ctx = await getAppContext();
  const manager = ctx.role === "owner" || ctx.role === "admin";
  const [apps, settings] = await Promise.all([
    // row level security: one's own, and for owners and admins everyone's
    ctx.supabase.from("ai_app_connections").select("id, user_id, app_name, app_host, rights, connected_at, last_used_at").eq("org_id", ctx.org.id).not("connected_at", "is", null).order("connected_at", { ascending: false }).limit(200),
    ctx.supabase.from("ai_chat_settings").select("apps_on").eq("org_id", ctx.org.id).maybeSingle(),
  ]);
  const others = [...new Set((apps.data ?? []).map((a) => a.user_id).filter((id) => id !== ctx.user.id))];
  const people = others.length ? await ctx.supabase.from("profiles").select("id, full_name, email").in("id", others) : null;
  const failed = apps.error ?? settings.error ?? people?.error;
  if (failed) throw new Error(`Could not load the AI apps: ${failed.message}`);
  const names = new Map((people?.data ?? []).map((p) => [p.id, p.full_name || p.email || "A teammate"]));

  return (
    <>
      <PageHeader title="AI" serifWord="apps" subtitle="Use Growth OS from Claude or another AI app, with your own access." />
      <AiAppsView
        address={mcpUrl()}
        on={settings.data?.apps_on ?? true}
        manager={manager}
        apps={(apps.data ?? []).map((a) => ({ id: a.id, name: a.app_name, host: a.app_host, rights: a.rights, connectedAt: a.connected_at!, lastUsedAt: a.last_used_at, who: a.user_id === ctx.user.id ? null : (names.get(a.user_id) ?? "A teammate") }))}
      />
    </>
  );
}
