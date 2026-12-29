import { canAsk } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { askChoices } from "@/lib/server-only/ask";
import { loadProjects } from "@/lib/server-only/board";
import { AskView } from "@/components/ask/AskView";
import { EmptyState } from "@/components/ui/EmptyState";

export const dynamic = "force-dynamic";

export default async function AskPage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const ctx = await getAppContext();
  const { supabase, org, brand, user, role, realRole } = ctx;

  if (!canAsk(role)) {
    return <EmptyState title="Ask AI is not open to viewers" hint="It spends the workspace's credits. An owner or admin can change your role in Team & access." />;
  }

  const boardLevel = ctx.features.find((f) => f.feature === "board")?.level ?? "none";
  const [chats, choices, projects] = await Promise.all([
    supabase.from("ai_chats").select("id, title, pinned, project_id, model, level, last_message_at").eq("org_id", org.id).order("last_message_at", { ascending: false }).limit(200),
    askChoices(supabase, org.id),
    boardLevel === "none" ? Promise.resolve([]) : loadProjects(ctx),
  ]);
  if (chats.error) throw new Error(`Could not load your chats: ${chats.error.message}`);

  if (!choices.possible.length) {
    return <EmptyState title="Ask AI is not switched on yet" hint="It will appear here as soon as it is." />;
  }

  const wanted = (await searchParams).chat;
  const list = (chats.data ?? []).map((c) => ({ id: c.id, title: c.title, pinned: c.pinned, projectId: c.project_id, model: c.model, level: c.level, lastMessageAt: c.last_message_at }));

  return (
    <AskView
      key={`${org.id}:${brand?.id ?? ""}`}
      initialChats={list}
      initialChat={list.some((c) => c.id === wanted) ? wanted! : null}
      models={choices.models.map((m) => ({ ...m, rates: choices.rates.get(m.id)! }))}
      possible={choices.possible}
      allowed={choices.allowed}
      canChoose={realRole === "owner" || realRole === "admin"}
      projects={projects.map((p) => ({ id: p.id, name: p.name }))}
      brandName={brand?.name ?? null}
      storageKey={`ask:${user.id}:${org.id}`}
    />
  );
}
