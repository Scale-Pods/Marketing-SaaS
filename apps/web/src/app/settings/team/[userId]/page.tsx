import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/app-context";
import { loadTeam } from "@/lib/server-only/team";
import { AppShell } from "@/components/AppShell";
import { MemberAccess } from "@/components/team/MemberAccess";

export const dynamic = "force-dynamic";

export default async function MemberPage({ params }: { params: Promise<{ userId: string }> }) {
  const [ctx, { userId }] = await Promise.all([getAppContext(), params]);
  // Only someone in this workspace can be found: the list is read with the viewer's own session.
  const member = (await loadTeam(ctx)).find((m) => m.userId === userId);
  if (!member) notFound();

  return (
    <AppShell
      currentOrg={ctx.org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <MemberAccess key={member.userId} member={member} canManage={ctx.role === "owner" || ctx.role === "admin"} viewerIsOwner={ctx.role === "owner"} />
    </AppShell>
  );
}
