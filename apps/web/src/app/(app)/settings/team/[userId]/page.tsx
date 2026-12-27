import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/app-context";
import { customRolesOn, loadCustomRoles, loadTeam } from "@/lib/server-only/team";
import { MemberAccess } from "@/components/team/MemberAccess";

export const dynamic = "force-dynamic";

export default async function MemberPage({ params }: { params: Promise<{ userId: string }> }) {
  const [ctx, { userId }] = await Promise.all([getAppContext(), params]);
  // Only someone in this workspace can be found: the list is read with the viewer's own session.
  const [members, roles, allowed] = await Promise.all([loadTeam(ctx), loadCustomRoles(ctx), customRolesOn(ctx)]);
  const member = members.find((m) => m.userId === userId);
  if (!member) notFound();

  return (
    <>
      <MemberAccess key={member.userId} member={member} roles={roles} canUseRoles={allowed} canManage={ctx.role === "owner" || ctx.role === "admin"} viewerIsOwner={ctx.role === "owner"} />
    </>
  );
}
