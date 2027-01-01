import Link from "next/link";
import { redirect } from "next/navigation";
import { backTo, connectSchema, isLoopback, redirectAllowed } from "@growth-os/shared";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { AllowApp } from "@/components/ai-apps/AllowApp";
import { appUrl, clientFor } from "@/lib/server-only/ai-apps";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect an AI app | Growth OS", robots: { index: false } };

function Stop({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <AuthLayout>
      <div className="w-full max-w-sm space-y-3">
        <h1 className="text-2xl font-semibold tracking-tighter text-foreground">{title}</h1>
        <p className="text-sm text-muted-foreground">{children}</p>
        <Link href="/dashboard" className="btn-ghost inline-flex min-h-[40px] items-center text-sm">Go to Growth OS</Link>
      </div>
    </AuthLayout>
  );
}

/** "Claude wants to use Growth OS": the person decides which workspace, and what it may do. */
export default async function ConnectAiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirect=${encodeURIComponent(`/connect-ai?${new URLSearchParams(raw)}`)}`);

  // Who is asking, and where the person would be sent, come first. Until both are sure, nobody is sent anywhere.
  const client = raw.client_id ? await clientFor(raw.client_id) : null;
  if (!client || !raw.redirect_uri || !redirectAllowed(client.redirects, raw.redirect_uri)) {
    return <Stop title="This app could not be checked">The link that brought you here is not complete, or it is not from the app it says it is. Nothing was connected. Start again from your AI app.</Stop>;
  }
  const parsed = connectSchema.safeParse(raw);
  if (!parsed.success) redirect(backTo(raw.redirect_uri, { error: "invalid_request", error_description: "Use response_type=code with an S256 code_challenge.", state: raw.state, iss: appUrl() }));
  const request = parsed.data;

  const { data, error } = await supabase.from("memberships").select("role, organization:organizations(id, name)").eq("user_id", user.id).eq("status", "active");
  if (error) throw new Error(`Could not read your workspaces: ${error.message}`);
  const mine = ((data ?? []) as unknown as { role: string; organization: { id: string; name: string } | null }[]).filter((m) => m.organization);
  if (!mine.length) return <Stop title="You have no workspace yet">Set up your workspace in Growth OS first, then connect the app again.</Stop>;
  const off = await supabase.from("ai_chat_settings").select("org_id").eq("apps_on", false).in("org_id", mine.map((m) => m.organization!.id));
  if (off.error) throw new Error(`Could not read your workspaces: ${off.error.message}`);
  const closed = new Set((off.data ?? []).map((r) => r.org_id));

  return (
    <AuthLayout>
      <AllowApp
        app={{ name: client.name, host: client.host, back: isLoopback(request.redirect_uri) ? "a program on this computer" : new URL(request.redirect_uri).hostname }}
        email={user.email ?? ""}
        request={request}
        workspaces={mine.map((m) => ({ id: m.organization!.id, name: m.organization!.name, viewer: m.role === "viewer", off: closed.has(m.organization!.id) }))}
        refuse={backTo(request.redirect_uri, { error: "access_denied", state: request.state, iss: appUrl() })}
      />
    </AuthLayout>
  );
}
