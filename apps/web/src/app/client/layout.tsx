import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { ClientShell } from "@/components/client/ClientShell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your projects | ScalePods Growth OS" };

/** Client View stands apart from the team's app: no menu, no workspace switcher, nothing of the team's. */
export default async function ClientLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?redirect=/client");
  return <ClientShell email={user.email ?? ""}>{children}</ClientShell>;
}
