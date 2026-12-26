import { AppShell } from "@/components/AppShell";
import { getAppContext } from "@/lib/app-context";

export const dynamic = "force-dynamic";

/**
 * The frame around every signed-in screen: it stays while the screen inside it changes. It is only decoration for
 * permissions: each screen still loads its own context and checks who may see it, because a frame that stays on
 * screen is not run again on the next click.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getAppContext();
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
      {children}
    </AppShell>
  );
}
