import { createClient } from "@/lib/supabase/server";
import { JoinForm } from "./JoinForm";

export const dynamic = "force-dynamic";

// The middleware sends signed-out visitors to /login?redirect=/client/join/<token> first.
export default async function ClientJoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="panel mx-auto max-w-md space-y-4 !p-8">
      <h1 className="text-2xl font-semibold text-foreground">You have been invited</h1>
      <p className="text-sm text-muted-foreground">
        Accept to see the work shared with you. You must be signed in with the email address the invitation was sent to, and that email must be confirmed.
      </p>
      {user?.email && <p className="text-sm text-foreground">Signed in as {user.email}</p>}
      <JoinForm token={token} />
    </div>
  );
}
