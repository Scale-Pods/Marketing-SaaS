import { notFound } from "next/navigation";
import { canAsk, type AskCard } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { PageHeader } from "@/components/ui/PageHeader";
import { StepView } from "@/components/ai-apps/StepView";

export const dynamic = "force-dynamic";

/** A step an AI app prepared. The person reads what it would do, and decides. */
export default async function StepPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getAppContext();
  if (!/^[0-9a-f-]{36}$/i.test(id) || !canAsk(ctx.role)) notFound();
  // row level security: one's own steps only
  const { data, error } = await ctx.supabase.from("ai_chat_actions").select("id, org_id, kind, show, status, ticket_number, result, app_name, by_app, created_at").eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not load the step: ${error.message}`);
  if (!data) notFound();
  const elsewhere = data.org_id === ctx.org.id ? null : (ctx.organizations.find((o) => o.organization.id === data.org_id)?.organization.name ?? "another workspace");
  return (
    <>
      <PageHeader title="A prepared" serifWord="step" subtitle={`${data.app_name ?? "Ask AI"} prepared this for you. Read it, then decide.`} />
      <StepView elsewhere={elsewhere} byApp={data.by_app && data.status === "done" ? data.app_name : null} card={{ id: data.id, kind: data.kind, show: data.show as unknown as AskCard, status: data.status, ticketNumber: data.ticket_number, result: data.result }} />
    </>
  );
}
